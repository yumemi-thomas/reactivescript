"""Run one command in a private process group, sampling group RSS on macOS."""
import os, signal, subprocess, sys, tempfile, time

def run(cmd, seconds=15, mib=640, stdin=None):
    start = time.monotonic()
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        p = subprocess.Popen(cmd, start_new_session=True, stdin=stdin, stdout=out, stderr=err)
        reason = None
        peak = 0
        try:
            while p.poll() is None:
                if time.monotonic() - start > seconds:
                    reason = 'time'
                    break
                try:
                    p.wait(timeout=.09)
                except subprocess.TimeoutExpired:
                    rows = subprocess.check_output(['ps','-axo','pgid=,rss='], text=True)
                    rss = sum(int(r) for g,r in (l.split() for l in rows.splitlines()) if g == str(p.pid))
                    peak = max(peak, rss)
                    if rss > mib*1024:
                        reason = 'rss'
                        break
        finally:
            try: os.killpg(p.pid, signal.SIGKILL)
            except ProcessLookupError: pass
            p.wait()
        if reason:
            return 124, b'', ('stopped at %s cap (%ss, %s MiB), sampled peak %.1f MiB\n' % (reason,seconds,mib,peak/1024)).encode()
        out.seek(0)
        err.seek(0)
        return p.returncode,out.read(),err.read()

if __name__ == '__main__':
    code,out,err = run(sys.argv[3:],int(sys.argv[1]),int(sys.argv[2]))
    sys.stdout.buffer.write(out)
    sys.stderr.buffer.write(err)
    sys.exit(code)
