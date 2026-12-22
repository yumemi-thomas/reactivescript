import { createContext, createComponent, merge, useContext } from "solid-js";

export function connect({ orEmpty, provided }) {
  let $PROVIDER_PROPS = "@solid-primitives/context:provider-props";
  function brandProvider(provider) {
    return Object.defineProperty(provider, $PROVIDER_PROPS, {
      value: true,
    });
  }
  let $EMPTY = Symbol("empty-context");
  function createContextProvider(factoryFn, defaults, options) {
    const ctx = createContext(defaults, options);
    return [
      brandProvider((props) => {
        return createComponent(ctx, {
          value: factoryFn(props),
          get children() {
            return props.children;
          },
        });
      }),
      () => useContext(ctx),
    ];
  }
  function createOptionalContextProvider(factoryFn, defaults, options) {
    const ctx = createContext(orEmpty(defaults, $EMPTY), options);
    return [
      brandProvider((props) => {
        const value = factoryFn(props);
        return createComponent(ctx, {
          value: orEmpty(value, $EMPTY),
          get children() {
            return props.children;
          },
        });
      }),
      () => {
        const value = useContext(ctx);
        return provided(value, $EMPTY);
      },
    ];
  }
  function createLayeredContext(factoryFn, defaults, options) {
    const ctx = createContext(defaults, options);
    return [
      brandProvider((props) => {
        const parent = useContext(ctx);
        return createComponent(ctx, {
          value: factoryFn(props, parent),
          get children() {
            return props.children;
          },
        });
      }),
      () => useContext(ctx),
    ];
  }
  function MultiProvider(props) {
    const { values } = props;
    const fn = (i) => {
      let item = values[i];
      if (!item) return props.children;
      let ctxProps = {
        get children() {
          return fn(i + 1);
        },
      };
      if (Array.isArray(item)) {
        const [provider, valueOrProps] = item;
        item = provider;
        if ($PROVIDER_PROPS in provider) ctxProps = merge(valueOrProps, ctxProps);
        else ctxProps.value = valueOrProps;
      }
      return createComponent(item, ctxProps);
    };
    return fn(0);
  }
  function ContextConsumer(props) {
    let context;
    if (props.provider.length === 0) {
      context = props.provider(undefined);
    } else {
      context = useContext(props.provider);
    }
    if (context === undefined) {
      if (typeof props.fallback === "function") {
        return props.fallback?.();
      }
      return props.fallback;
    }
    return props.children(context);
  }
  return {
    ContextConsumer,
    MultiProvider,
    createContextProvider,
    createLayeredContext,
    createOptionalContextProvider,
  };
}
