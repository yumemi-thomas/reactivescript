import { action, affects, createMemo, onCleanup, refresh } from "solid-js";
import { print } from "graphql";

export function connect({ asAccessor, skipQuery, variablesFor, hasErrors }) {
  const GraphQLError = class extends Error {
    constructor(message, locations, extensions) {
      super(message);
      this.locations = locations;
      this.extensions = extensions;
    }
    locations;
    extensions;
  };
  const createGraphQLClient =
    (url, options = {}) =>
    (query, ...args) => {
      const variables = variablesFor(args),
        queryOptions = args[1];
      const getUrl = asAccessor(url),
        getVariables = asAccessor(variables),
        getOptions = asAccessor(options);
      return createMemo(() => {
        const url2 = getUrl(),
          variables2 = getVariables(),
          options2 = getOptions();
        if (skipQuery(url2, variables2)) return undefined;
        const controller = new AbortController();
        const clientSignal = options2.signal;
        const abortFromClient = () => controller.abort(clientSignal?.reason);
        if (clientSignal?.aborted) abortFromClient();
        else clientSignal?.addEventListener("abort", abortFromClient, { once: true });
        onCleanup(() => {
          clientSignal?.removeEventListener("abort", abortFromClient);
          controller.abort();
        });
        return request(url2, query, { ...options2, signal: controller.signal, variables: variables2 });
      }, queryOptions);
    };
  const createGraphQLMutation = (url, options = {}) => {
    const getUrl = asAccessor(url),
      getOptions = asAccessor(options);
    const run = action(function* (mutation, variables = {}, mutationOptions = {}) {
      const { optimistic, refresh: targets = [], multipart, signal } = mutationOptions;
      for (const target of targets) affects(target);
      optimistic?.(variables);
      const requestOptions = { ...getOptions(), ...(signal && { signal }), variables };
      const result = yield multipart
        ? multipartRequest(getUrl(), mutation, requestOptions)
        : request(getUrl(), mutation, requestOptions);
      for (const target of targets) refresh(target);
      return result;
    });
    return run;
  };
  async function request(url, query, options = {}) {
    const { fetcher = fetch, variables = {}, method = "POST" } = options;
    const query_string = typeof query == "string" ? query : print(query);
    const res = await fetcher(url, {
      ...options,
      method,
      body: JSON.stringify({ query: query_string, variables }),
      headers: {
        "content-type": "application/json",
        ...options.headers,
      },
    });
    const data = await res.json();
    if (hasErrors(data)) {
      throw new GraphQLError(
        data.errors[0].message,
        data.errors[0].locations,
        data.errors[0].extensions,
      );
    }
    return data.data;
  }
  async function multipartRequest(url, query, options = {}) {
    const { fetcher = fetch, variables = {} } = options;
    const query_string = typeof query == "string" ? query : print(query);
    const res = await fetcher(url, {
      ...options,
      method: "POST",
      body: makeMultipartBody(query_string, variables),
      // no default `content-type`: `fetch` sets `multipart/form-data` together with the generated
      // boundary for a FormData body. A caller-provided header (from `options.headers`) is preserved.
      headers: options.headers,
    });
    const data = await res.json();
    if (hasErrors(data)) {
      throw new GraphQLError(
        data.errors[0].message,
        data.errors[0].locations,
        data.errors[0].extensions,
      );
    }
    return data.data;
  }
  function makeMultipartBody(query, variables) {
    const parts = [];
    function copyValue(r, k, v, path) {
      if (v instanceof Blob) {
        parts.push({
          blob: v,
          path: path.join(".") + "." + k,
        });
        r[k] = null;
      } else {
        if (typeof v === "object" && v != null) {
          path.push(k);
          r[k] = copyObject(v, path);
          path.pop();
        } else {
          r[k] = v;
        }
      }
    }
    function copyObject(obj, path) {
      const r = obj.constructor();
      for (const [k, v] of Object.entries(obj)) {
        copyValue(r, k, v, path);
      }
      return r;
    }
    variables = copyObject(variables, ["variables"]);
    const formData = new FormData();
    formData.append("operations", JSON.stringify({ query, variables }));
    formData.append("map", JSON.stringify(Object.fromEntries(parts.map((x, i) => [`${i}`, [x.path]]))));
    for (let i = 0; i < parts.length; i++) {
      formData.append(`${i}`, parts[i].blob);
    }
    return formData;
  }
  const gql = (query, ...expressions) =>
    query
      .map((s, i) => `${s}${expressions[i] ?? ""}`)
      .join("")
      .replace(/#[^\r\n]*/g, "")
      .replace(/\r?\n|\r/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  return {
    GraphQLError,
    createGraphQLClient,
    createGraphQLMutation,
    gql,
    makeMultipartBody,
    multipartRequest,
    request,
  };
}

export { instantiate as startCreateGraphQLMutation } from "./instantiate.js";
