export const forward =
  (send) =>
  ({ payload }) =>
    send(payload);
export const wrapData = (send) => (payload) => send({ data: payload });
