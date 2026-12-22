// A fresh subscription per iterator. Handle multiple pending next() calls
// and settle all outstanding reads when the consumer cancels.
export function eventIterator(subscribe) {
  return {
    [Symbol.asyncIterator]() {
      const queue = [], waiting = [];
      let done = false;
      const stop = subscribe(value => {
        if (done) return;
        const item = { done: false, value };
        if (waiting.length) waiting.shift()(item);
        else queue.push(item);
      });
      return {
        next() {
          if (done) return Promise.resolve({ done: true });
          if (queue.length) return Promise.resolve(queue.shift());
          return new Promise(resolve => waiting.push(resolve));
        },
        async return() {
          if (!done) {
            done = true;
            stop();
            queue.length = 0;
            for (const finish of waiting.splice(0)) finish({ done: true });
          }
          return { done: true };
        },
      };
    },
  };
}
