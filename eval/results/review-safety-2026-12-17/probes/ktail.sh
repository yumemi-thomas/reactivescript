node setup.mjs | tail -1; for f in k2 k3; do RXC_NAME=rxc-cur node $f.mjs 2>&1 | cut -c1-420; done
