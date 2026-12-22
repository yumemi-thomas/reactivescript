// Host bindings for each compared source directory. Nested tests share the
// corresponding family entry. No original module is imported on the RX side.
export const families = {
  "accordion": "Root Item Header Trigger Content",
  "alert": "Root",
  "badge": "Root",
  "breadcrumbs": "Root Link Separator",
  "button": "Root",
  "card": "Root Header HeaderAction Title Description Content Footer",
  "checkbox": "Root Input Control Label Indicator Description ErrorMessage",
  "collapsible": "Root Trigger Content",
  "divider": "Root",
  "form-control": "createFormControl FormControlContext FormControlLabel FormControlDescription FormControlErrorMessage",
  "i18n": "I18nProvider useLocale createDefaultLocale",
  "image": "Root Img Fallback",
  "link": "Root",
  "listbox": "Root Item Section ItemLabel ItemDescription ItemIndicator",
  "meter": "Root Label Track Fill ValueLabel",
  "number-field": "Root Label Input HiddenInput Description ErrorMessage IncrementTrigger DecrementTrigger",
  "pagination": "Root Item Items Ellipsis Previous Next",
  "polymorphic": "Polymorphic",
  "primitives/create-toggle-state": "createToggleState",
  "primitives/create-disclosure-state": "createDisclosureState",
  "primitives/create-tag-name": "createTagName",
  "progress": "Root Label Track Fill ValueLabel",
  "radio-group": "Root Label Description ErrorMessage Item ItemInput ItemLabel ItemControl ItemDescription ItemIndicator",
  "separator": "Root",
  "spin-button": "Root",
  "statistic": "Root Label Description Value Trend",
  "steps": "Root List Item Trigger Indicator Separator Content CompletedContent Progress NextTrigger PrevTrigger",
  "switch": "Root Input Control Label Thumb Description ErrorMessage",
  "tabs": "Root List Trigger Content Indicator",
  "text-field": "Root Input TextArea Label Description ErrorMessage",
  "toggle-button": "Root",
  "toggle-group": "Root Item",
};

// These specs use direct source imports, rather than the family index.
export const directImports = {
  "primitives/create-toggle-state": ["create-toggle-state.ts"],
  "primitives/create-disclosure-state": ["create-disclosure-state.ts"],
  "primitives/create-tag-name": ["create-tag-name.ts"],
  polymorphic: ["polymorphic.tsx"],
  "form-control": [
    "create-form-control.tsx", "form-control-context.tsx", "form-control-description.tsx",
    "form-control-error-message.tsx", "form-control-label.tsx",
  ],
  i18n: ["create-default-locale.ts", "i18n-provider.tsx", "index.tsx"],
};

