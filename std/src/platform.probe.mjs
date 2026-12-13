export const probes = { encodeURIComponent: { args: () => ["a b/c"] }, decodeURIComponent: { args: () => ["a%20b%2Fc"] }, encodeURI: { args: () => ["/a b"] }, decodeURI: { args: () => ["/a%20b"] } };
