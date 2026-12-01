// rx-verify's probe for @rx-types/solid-i18next (09 MO-15c): what only an app has — an i18next instance of its own,
// initialized (the package's own default is the global instance, which nothing initializes here), given by the package's
// provider. The hooks' `instantiates` is shown with no owner (Solid's development build says so), apart from this.
import i18next from "i18next";
import { I18nextProvider } from "solid-i18next";
const instance = () => { const i = i18next.createInstance(); i.init({ showSupportNotice: false, lng: "en", resources: { en: { translation: { hi: "Hi" } } } }); return i; };
export const provide = (children, s) => s.createComponent(I18nextProvider, { i18n: instance(), get children() { return children(); } });
export const probes = { I18nextProvider: { props: () => ({ i18n: instance() }) }, Trans: { props: () => ({ key: "hi" }) } };
