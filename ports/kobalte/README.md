# Kobalte components in ReactiveScript

This package ports selected families from [Kobalte core 2.0.0-alpha.5](https://github.com/kobaltedev/kobalte/tree/9c237a0674ca9b0dfce36697d8f5c8450374856d/packages/core/src) at revision `9c237a0674ca9b0dfce36697d8f5c8450374856d`. The browser, SSR and declaration builds come from the local `.rx` sources. Kobalte itself is only needed for the optional comparison suite. See [NOTICE](NOTICE), [LICENSE.md](LICENSE.md) and [LICENSE-APACHE-2.0](LICENSE-APACHE-2.0) for attribution.

## Using the package

Use the [flat exports](src/index.rx) such as `Tabs`, `TabsList` and `TabsTrigger`, or import the corresponding `Root`, `List` and `Trigger` from [a family entry](src/entries/tabs.rx). The entries re-export the same implementation and share context identities.

```rx
import { Root as Tabs, List, Trigger, Content } from "@rx-ports/kobalte/tabs"
import { ToggleButton } from "@rx-ports/kobalte"

export default component Page() {
  source tab := "profile"
  <Tabs value={tab} onChange={next => { tab := next }}>
    <List aria-label="Account">
      <Trigger value="profile">Profile</Trigger>
      <Trigger value="alerts">Alerts</Trigger>
    </List>
    <Content value="profile">Your profile</Content>
    <Content value="alerts">
      <ToggleButton>
        {view (state) { <span>{state.pressed() ? "Mute" : "Unmute"}</span> }}
      </ToggleButton>
    </Content>
  </Tabs>
}
```

For controlled values, update the supplied source in the change handler. An omitted controlled value leaves the state with the component. A component can also read a named context, as in [the tab summary](test/summary.rx) and [the form consumer](test/fields.rx). [Pagination](test/pages.rx) demonstrates named views whose items receive both typed arguments and the enclosing pagination context.

## Source coverage

| Kobalte paths under packages/core/src | Implementation and behavior |
| --- | --- |
| button, toggle-button, link, polymorphic | [Button](src/button.rx), [ToggleButton](src/toggle-button.rx), [Link](src/elements.rx) and [Polymorphic](src/polymorphic.rx) handle native and emulated elements, accessibility attributes, controlled press state and render callbacks. |
| alert, badge, divider, separator, skeleton, breadcrumbs | [Elements](src/elements.rx) and [breadcrumbs](src/breadcrumbs.rx) implement roles, orientation, current links, translations, separators and skeleton styles. |
| collapsible, accordion, toggle-group, tabs | [Collapsible](src/collapsible.rx), [Accordion](src/accordion.rx), [ToggleGroup](src/toggle-group.rx) and [Tabs](src/tabs.rx) use [selection](src/selection.rx) and [presence](src/presence.rx) for registered elements, controlled selection, roving focus, keyboard navigation, indicators, dimensions and panel lifetimes. |
| form-control, checkbox, switch, text-field | [Common fields](src/form-control.rx), [checks](src/checks.rx) and [text editing](src/text-field.rx) wire labels, descriptions, validation, reset, hidden inputs, caret restoration, text area resizing and Enter submission. Switch and Checkbox support static children and state callbacks. |
| radio-group, segmented-control | [Radio groups](src/radio-group.rx) own the native radios, per-item associations, selection and form reset. [Segmented controls](src/segmented-control.rx) add orientation, item tracking and indicator measurements. |
| number-field, spin-button, live-announcer | [NumberField](src/number-field.rx), [decimal helpers](src/number.rx) and [SpinButton](src/spin-button.rx) handle text versus raw numbers, controlled input, keyboard and wheel steps, hidden form data, constraints and live announcements. |
| meter, progress, card, statistic, i18n | [Ranges](src/meter.rx), [labels and statistics](src/card.rx), and [locale](src/i18n.rx) handle range semantics, CSS variables, localized numbers, translated trends, layout direction and language changes. |
| pagination, image | [Pagination](src/pagination.rx) implements sibling windows, fixed item counts, optional ellipses, boundaries and custom renderers. [Image](src/image.rx) handles preload status, delayed fallback and cancellation. |

The native sibling package `@rx-ports/solid-primitives` supplies controlled toggle state, the form-control context and registrations, focusable tree walker, presence and resize observation. Its distribution must be built first.

### JavaScript boundaries

- [dom.js](src/dom.js) invokes Solid event handlers and refs, combines style inputs, measures elements, orders DOM nodes, handles focus and observers, schedules frames and timers, checks render callbacks, creates numeric ranges and preloads browser images.
- [form-dom.js](src/form-dom.js) handles DOM properties, caret updates, synthetic input events, form reset timing, textarea measurement and submission.
- [intl.js](src/intl.js) wraps the browser language and its shared subscription, `Intl.Locale`, `@internationalized/number` and JavaScript number operations. Format policy, bounds, stepping and decimal snapping live in ReactiveScript.
- [live-region.js](src/live-region.js) owns the two document-level live regions and timed DOM removal. The `.rx` layer chooses what to announce, when to clear it and how long to retain it.
- Each adapter has matching `.d.rx` and `.d.ts` files. [Solid declarations](src/rx-types) describe the platform renderer and ID allocator.

## Verification

After the repository toolchain has been built, run these commands from the repository root. The native test also needs the Chromium installation used by the workspace Playwright version.

```sh
node ports/setup.mjs
npm ci --prefix ports/solid-primitives --legacy-peer-deps --ignore-scripts
npm run --prefix ports/solid-primitives build
npm ci --prefix ports/kobalte --legacy-peer-deps --ignore-scripts
node ports/kobalte/test.mjs
```

[The native test](test.mjs) builds the library, installs its distribution and manifest into an isolated consumer, checks the emitted declarations with strict TypeScript settings, and rejects invalid field types, invalid render arguments and missing provider contexts. It compiles the multi-file [consumer](test/cases.rx) for DOM and SSR, checks deterministic HTML in separate request scopes, then drives both fresh rendering and hydration in Chromium. It verifies form data and reset, real image decoding with intercepted requests, focus, geometry, dynamic IDs, locale updates, listener cleanup and observer disposal.

[The comparison runner](upstream.mjs) needs the source checkout at the revision above with its pnpm dependencies installed. Set `KOBALTE` to that checkout or use the default `kobalte` directory at the repository root.

```sh
KOBALTE=/path/to/kobalte node ports/kobalte/upstream.mjs
node ports/kobalte/upstream.mjs tabs pagination number-field
```

The runner copies the original test files byte-for-byte into two local trees. One imports Kobalte source. The other imports the compiled package entries through the ReactiveScript JavaScript host API. Helpers returning stable objects are read once at the host boundary, preserving their live accessors. Both trees use the same Solid installation. The runner enables the upstream cases normally skipped on GitHub Actions in both trees.

At the pinned revision the 27 compared suites contain 415 DOM tests plus three TextField SSR tests per implementation. Vitest reports both trees together. jsdom prints its unsupported `requestSubmit()` notice for each TextField suite, and the browser test checks real submission. Skeleton, SegmentedControl and the live announcer have browser coverage here and no standalone spec in this revision.

## Differences and limits

- The package provides named components and context bindings. The original attached members such as `Tabs.Trigger`, every original type alias, and TSX-specific context hooks are outside this API. Use `use tabs`, `use checkbox` and the corresponding named bindings in ReactiveScript.
- Native component props support HTML tag overrides. The JavaScript `Polymorphic` host also accepts Solid components. Native component references passed as `as` are currently rejected by the compiler.
- Collections implement inline DOM selection for the components above. Virtualized lists and the rest of Kobalte's selection APIs are outside this implementation. Horizontal movement follows a provided locale or the element's computed direction.
- Pagination includes default numbered buttons and an ellipsis for callers who omit the renderers. As in the pinned source, `disabled` on its root sets a data attribute. The step controls disable themselves at their page boundaries.
- SSR form associations use predictable default IDs. Explicit label, description and field IDs take effect when registrations run in the browser. Reset handlers restore the accepted state after the browser's native reset. NumberField also enforces zero limits and guards wheel and step changes on read-only inputs. Accordion content accepts an explicit ID.
- The locale helpers cover locale, direction and number formatting. Other Kobalte modules, including overlays, menus, select, combobox, calendar and color pickers, are outside this port. The suites establish the behaviors tested at this revision. They do not establish exhaustive compatibility or screen-reader output across browsers.
