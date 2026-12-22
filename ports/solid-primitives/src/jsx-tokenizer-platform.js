import { createComponent, createMemo, DEV } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ asArray, acceptsToken }) {
  let $TOKENIZER = Symbol(!isServer && DEV ? "jsx-tokenizer" : "");
  function createTokenizer(options) {
    return {
      [$TOKENIZER]: Symbol(!isServer && DEV ? options?.name || "jsx-tokenizer" : ""),
    };
  }
  function createToken(...args) {
    const symbol =
      (args[0]?.[$TOKENIZER] ? args.shift()[$TOKENIZER] : undefined) ??
      Symbol(!isServer && DEV ? args[0]?.name || args[1]?.name || "jsx-token" : "");
    const comp = (props) => {
      const token = args[1]
        ? () => createComponent(args[1], props)
        : () => {
            !isServer &&
              DEV && // oxlint-disable-next-line no-console
              console.warn(`Tokens can only be rendered with resolveTokens. ("${symbol.description}")`);
            return "";
          };
      token.data = args[0] ? args[0](props) : props;
      token[$TOKENIZER] = symbol;
      return token;
    };
    comp[$TOKENIZER] = symbol;
    return comp;
  }
  const objectTokens = new WeakMap();
  function createObjectToken(...args) {
    const symbol =
      (args[0]?.[$TOKENIZER] ? args.shift()[$TOKENIZER] : undefined) ??
      Symbol(!isServer && DEV ? args[0]?.name || "jsx-token" : "");
    const comp = (props) => {
      const token = { data: args[0] ? args[0](props) : props };
      objectTokens.set(token, symbol);
      return token;
    };
    comp[$TOKENIZER] = symbol;
    return comp;
  }
  function getTokenSymbol(value) {
    if (typeof value === "function") return value[$TOKENIZER];
    if (value !== null && typeof value === "object") return objectTokens.get(value);
    return undefined;
  }
  function getResolvedTokens(resolved, value, symbols, addElements) {
    if (typeof value === "function" && !value.length) {
      if (symbols.has(value[$TOKENIZER])) resolved.push(value);
      else getResolvedTokens(resolved, value(), symbols, addElements);
    } else if (Array.isArray(value))
      for (let i = 0; i < value.length; i++)
        getResolvedTokens(resolved, value[i], symbols, addElements);
    else if (value !== null && typeof value === "object" && objectTokens.has(value)) {
      if (addElements || symbols.has(objectTokens.get(value))) resolved.push(value);
    } else if (addElements) resolved.push(value);
    else if (!isServer && DEV && value)
      console.warn(`Invalid JSX Element passed to token resolver:`, value);
    return resolved;
  }
  function resolveTokens(tokenizers, fn, options) {
    const symbols = new Set(asArray(tokenizers).map((p) => p[$TOKENIZER]));
    const children = createMemo(fn);
    return createMemo(() => getResolvedTokens([], children(), symbols, options?.includeJSXElements));
  }
  function isToken(parsers, value) {
    const symbol = getTokenSymbol(value);
    if (!symbol) return false;
    return acceptsToken(parsers, symbol, $TOKENIZER, Array.isArray(parsers));
  }
  return {
    createObjectToken,
    createToken,
    createTokenizer,
    isToken,
    resolveTokens,
  };
}
