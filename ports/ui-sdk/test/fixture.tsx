// The same call sites run against both packages, compiled with Solid's DOM and SSR transforms.
import { createEffect, createSignal, createStore, createMemo, For } from "solid-js"
import { createToggleController, createToggleGroupController } from "@ui-sdk/core/toggle"
import { tabs as tabsPrimitive, createTabsController } from "@ui-sdk/core/tabs"
import { createToolbarController } from "@ui-sdk/core/toolbar"
import { createAccordionController } from "@ui-sdk/core/accordion"
import { createCollapsibleController } from "@ui-sdk/core/collapsible"
import { createTooltipController } from "@ui-sdk/core/tooltip"
import { createListboxController } from "@ui-sdk/core/listbox"
import { createRadioGroupController } from "@ui-sdk/core/radio"
import { createSegmentedControlController } from "@ui-sdk/core/segmented-control"
import { createInputController } from "@ui-sdk/core/input"
import { parts } from "#parts"

export function buttons(api) {
  const { Button, Separator } = parts()
  const [link, setLink] = createSignal(true)
  const publish = (data, event, details) => {
    api.log.push([data, event.currentTarget.id, details.source])
    return new Promise(resolve => { api.finish = resolve })
  }
  api.link = setLink
  return <>
    <Button id="send" onClick={[publish, "save"]} class={s => s.pending ? "waiting" : "ready"}>Send</Button>
    <Button id="blocked" disabled onClick={() => api.log.push("blocked")}>Blocked</Button>
    <Button id="archive" disabled focusableWhenDisabled onClick={() => api.log.push("archive")}>Archive</Button>
    <Button id="docs" disabled={!link()} render={link() ? props => <a {...props} href="#docs" /> : undefined}>Docs</Button>
    <Separator orientation="vertical" />
    <Separator decorative />
  </>
}

export function toggles(api) {
  const { Toggle, ToggleIcon, ToggleGroup } = parts()
  const control = createToggleController()
  const group = createToggleGroupController()
  const [state, setState] = createStore({ value: ["c"] })
  api.control = control
  api.group = group
  api.choose = value => setState(state => { state.value[0] = value })
  return <>
    <Toggle id="star" controller={control} defaultPressed="mixed"
      ref={node => { api.star = node }}
      onClick={[(data, event) => api.log.push([data, event.currentTarget.id]), "first"]}
      onPressedChange={(value, { reason }) => api.log.push([value, reason])}
      class={s => s.pressed === true ? "on" : "off"}
      style={s => ({ color: s.pressed === true ? "red" : "blue" })}>
      {s => <b>{s.pressed === true ? "★" : "☆"}</b>}
    </Toggle>
    <Toggle id="icon" aria-label="Favorite" render={(props, state) => <span {...props} title={String(state.pressed)} />}>
      <ToggleIcon mirror>!</ToggleIcon>
    </Toggle>
    <Toggle id="prevent" onClick={e => e.preventDefault()}>Prevent</Toggle>
    <Toggle id="cancel" onPressedChange={(_, d) => d.cancel()}>Cancel</Toggle>
    <ToggleGroup id="controlled" value={state.value} aria-label="Alignment"
      onValueChange={(value, d) => { api.log.push([value, d.reason]); setState(s => { s.value = value }) }}>
      <Toggle value="a">A</Toggle>
      <Toggle value="b" disabled>B</Toggle>
      <Toggle value="c">C</Toggle>
    </ToggleGroup>
    <ToggleGroup id="multi" multiple defaultValue={["b"]} aria-label="Style" controller={group}
      onValueChange={value => api.log.push(value)}>
      <Toggle value="a">A</Toggle>
      <Toggle value="b">B</Toggle>
      <Toggle value="c" onPressedChange={(_, d) => d.cancel()}>C</Toggle>
    </ToggleGroup>
    <ToggleGroup id="rtl" dir="rtl" loop={false} aria-label="RTL">
      <Toggle value="a">A</Toggle>
      <Toggle value="b">B</Toggle>
    </ToggleGroup>
  </>
}

export function tabs(api) {
  const { Tabs, TabsList, TabsTab, TabsTabIcon, TabsIndicator, TabsPanel } = parts()
  const control = createTabsController()
  const [reverse, setReverse] = createSignal(false)
  const [mode, setMode] = createSignal("manual")
  const [orientation, setOrientation] = createSignal("horizontal")
  api.control = control
  api.reverse = setReverse
  api.mode = setMode
  api.orientation = setOrientation
  return <>
    <Tabs id="switcher" controller={control} orientation={orientation()} activation={mode()}
      onValueChange={(value, { reason }) => api.log.push([value, reason])}>
      <TabsList aria-label="Sections">
        <TabsTab value="a" id="account" class={s => s.selected ? "current" : "idle"}>
          <TabsTabIcon mirror>!</TabsTabIcon>Account
        </TabsTab>
        <TabsTab value="b">Billing</TabsTab>
        <TabsTab value="c" disabled>Hidden</TabsTab>
        <TabsIndicator followHover style={{ opacity: 0.9 }} />
      </TabsList>
      <TabsPanel value="a" id="account-panel">Account panel</TabsPanel>
      <TabsPanel value="b" keepMounted>Billing panel</TabsPanel>
      <TabsPanel value="c">Hidden panel</TabsPanel>
    </Tabs>
    <Tabs id="rebind" defaultValue="a">
      <TabsList aria-label="Changing keys">
        <TabsTab value={reverse() ? "b" : "a"}>{reverse() ? "B" : "A"}</TabsTab>
        <TabsTab value={reverse() ? "a" : "b"}>{reverse() ? "A" : "B"}</TabsTab>
      </TabsList>
      <TabsPanel value="a">A panel</TabsPanel>
      <TabsPanel value="b">B panel</TabsPanel>
    </Tabs>
  </>
}

export function toolbar(api) {
  const { Toolbar, ToolbarButton, ToolbarGroup, ToolbarInput, ToolbarLink, ToolbarSeparator, ToggleGroup, Toggle } = parts()
  const [locked, setLocked] = createSignal(true)
  const control = createToolbarController()
  api.locked = setLocked
  api.control = control
  return <>
    <button id="before">Before</button>
    <Toolbar aria-label="Formatting" controller={control}>
      <ToggleGroup defaultValue={["bold"]} aria-label="Style" multiple>
        <Toggle value="bold">Bold</Toggle>
        <Toggle value="italic">Italic</Toggle>
      </ToggleGroup>
      <ToolbarSeparator render={props => <hr {...props} />} />
      <ToolbarGroup disabled={locked()} aria-label="History">
        <ToolbarButton id="undo" onClick={() => api.log.push("undo")}>Undo</ToolbarButton>
        <Toggle id="check">Spellcheck</Toggle>
        <ToolbarLink id="link" href="#docs">Docs</ToolbarLink>
      </ToolbarGroup>
      <ToolbarInput id="field" aria-label="Comment" value="Draft" />
      <ToolbarButton id="cut" render={props => <span {...props} />} onClick={() => api.log.push("cut")}>Cut</ToolbarButton>
    </Toolbar>
    <button id="after">After</button>
  </>
}


import { createDialogController } from "@ui-sdk/core/dialog"

export function dialog(api) {
  const {
    Dialog, DialogTrigger, DialogBackdrop, DialogContent, DialogTitle, DialogDescription,
    DialogClose, DialogShortcut, AlertDialog, AlertDialogTrigger, AlertDialogContent,
    AlertDialogTitle, AlertDialogDescription, AlertDialogClose, AlertDialogBackdrop, AlertDialogShortcut,
  } = parts()
  const [open, setOpen] = createSignal(false)
  const [dirty, setDirty] = createSignal(false)
  const save = () => new Promise(resolve => { api.finish = resolve })
  api.dirty = setDirty
  api.open = setOpen
  return <Dialog open={open()} dismissible={!dirty()}
    onDismissAttempt={details => api.log.push(["attempt", details.reason])}
    onOpenChange={(value, d) => { api.log.push([value, d.reason]); setOpen(value) }}>
    <DialogTrigger id="edit" shortcut="mod+k" class={state => state.open ? "open" : "closed"}>
      Edit profile <DialogShortcut />
    </DialogTrigger>
    <DialogBackdrop />
    <DialogContent class={state => state.open ? "open" : "closed"}>
      <DialogTitle id="dialog-title" render={props => <h3 {...props} />}>Profile settings</DialogTitle>
      <DialogDescription id="dialog-desc">Make changes to your profile.</DialogDescription>
      <input id="name" aria-label="Display name" value="Ada" />
      <AlertDialog onOpenChange={(value, d) => api.log.push(["alert", value, d.reason])}>
        <AlertDialogTrigger id="remove" shortcut="mod+e">Remove <AlertDialogShortcut /></AlertDialogTrigger>
        <AlertDialogBackdrop />
        <AlertDialogContent>
          <AlertDialogTitle>Delete project?</AlertDialogTitle>
          <AlertDialogDescription>You cannot undo this.</AlertDialogDescription>
          <AlertDialogClose id="cancel">Cancel</AlertDialogClose>
          <AlertDialogClose id="delete" action={save}>Delete</AlertDialogClose>
        </AlertDialogContent>
      </AlertDialog>
      <DialogClose id="done">Done</DialogClose>
    </DialogContent>
  </Dialog>
}

export function external(api) {
  const { Dialog, DialogTrigger, DialogContent, DialogClose, DialogShortcut } = parts()
  const controller = createDialogController()
  api.control = controller
  return <>
    <DialogTrigger id="outside" controller={controller} shortcut="mod+k" payload="first">
      First <DialogShortcut />
    </DialogTrigger>
    <Dialog controller={controller} modal={false}
      onPayloadChange={payload => api.log.push(payload)}
      onOpenChange={(value, d) => api.log.push([value, d.reason])}>
      <DialogTrigger id="inside" payload="second">Second</DialogTrigger>
      <DialogContent aria-label="Shared">
        {state => <><span id="payload">{state.payload}</span><DialogClose value="accepted">Accept</DialogClose></>}
      </DialogContent>
    </Dialog>
  </>
}

export function viewport(api) {
  const { Dialog, DialogTrigger, DialogBackdrop, DialogContent, DialogTitle, DialogViewport, DialogClose } = parts()
  return <Dialog defaultOpen>
    <DialogTrigger id="trigger">Show</DialogTrigger>
    <DialogBackdrop />
    <DialogViewport keepMounted>
      <div class="center">
        <DialogContent keepMounted>
          <DialogTitle>Profile</DialogTitle>
          <input id="nickname" aria-label="Nickname" />
          <DialogClose id="hide">Close</DialogClose>
        </DialogContent>
      </div>
    </DialogViewport>
  </Dialog>
}

export function portal(api) {
  const { Dialog, DialogTrigger, DialogBackdrop, DialogContent, DialogTitle, DialogClose } = parts()
  const container = typeof document === "undefined" ? undefined : document.querySelector("#portal-root")
  const controller = createDialogController()
  api.control = controller
  return <Dialog controller={controller} container={container} presentation="sheet">
    <DialogTrigger id="origin">Open</DialogTrigger>
    <DialogBackdrop />
    <DialogContent>
      <DialogTitle>Profile</DialogTitle>
      <Dialog>
        <DialogTrigger id="options">Options</DialogTrigger>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <DialogClose id="nested-close">Close settings</DialogClose>
        </DialogContent>
      </Dialog>
    </DialogContent>
  </Dialog>
}


export function forms(api) {
  const {
    Field, FieldLabel, FieldControl, FieldDescription, FieldError, FieldSet, FieldGroup,
    FieldLegend, Label, Switch, SwitchThumb, Checkbox, CheckboxGroup, CheckboxIndicator,
  } = parts()
  const [locked, setLocked] = createSignal(false)
  const [disabled, setDisabled] = createSignal(false)
  api.locked = setLocked
  api.disabled = setDisabled
  return <>
    <form id="settings" onSubmit={event => { event.preventDefault(); api.log.push("submitted") }}>
      <FieldGroup>
        <Field name="terms">
          <FieldLabel>Accept the terms</FieldLabel>
          <Checkbox id="terms" required value="yes" onCheckedChange={(value, details) => api.log.push([value, details.reason])}>
            <CheckboxIndicator>✓</CheckboxIndicator>
          </Checkbox>
          <FieldDescription>Required.</FieldDescription>
          <FieldError match="valueMissing">Please accept.</FieldError>
        </Field>
        <Field name="toppings">
          <FieldLabel>Toppings</FieldLabel>
          <CheckboxGroup id="toppings" allValues={["cheese", "olives"]} defaultValue={["cheese"]}>
            <Checkbox parent aria-label="All" id="all"><CheckboxIndicator keepMounted>All</CheckboxIndicator></Checkbox>
            <label><Checkbox value="cheese" />Cheese</label>
            <Field><FieldLabel>Olives</FieldLabel><Checkbox id="olives" value="olives" /></Field>
          </CheckboxGroup>
        </Field>
        <FieldSet disabled={locked()}>
          <FieldLegend>Network</FieldLegend>
          <FieldDescription>Network settings.</FieldDescription>
          <Field name="wifi" disabled={disabled()}>
            <FieldLabel>Wi-Fi</FieldLabel>
            <Switch defaultChecked id="wifi">
              <SwitchThumb>{state => state.checked ? "I" : "O"}</SwitchThumb>
            </Switch>
          </Field>
        </FieldSet>
        <Field name="email">
          <FieldLabel>Email</FieldLabel>
          <FieldDescription>First</FieldDescription>
          <FieldControl id="email" type="email" required />
          <FieldDescription>Second</FieldDescription>
          <FieldError />
        </Field>
      </FieldGroup>
      <Label for="nickname">Nickname</Label><input id="nickname" />
      <button type="submit" id="save">Save</button>
      <button type="reset" id="reset">Reset</button>
    </form>
    <FieldLabel id="other">
      <Field><Checkbox name="weekly" form="settings" />News</Field>
    </FieldLabel>
  </>
}

export function paged(api) {
  const { CheckboxGroup, Checkbox, CheckboxIndicator, Switch } = parts()
  const pages = [["a", "b", "c"], ["x", "y"]]
  const [index, setIndex] = createSignal(0)
  const [selected, setSelected] = createSignal([])
  const [disabled, setDisabled] = createSignal(false)
  const [enabled, setEnabled] = createSignal(false)
  const rows = createMemo(() => pages[index()])
  const checked = createMemo(() => selected().filter(id => rows().includes(id)))
  api.page = setIndex
  api.disabled = setDisabled
  return <>
    <CheckboxGroup id="rows" aria-label="Rows" value={checked()} onValueChange={setSelected}
      allValues={rows()} disabled={disabled()} name={disabled() ? "selected" : undefined}>
      <Checkbox parent aria-label="All"><CheckboxIndicator>✓</CheckboxIndicator></Checkbox>
      <For each={rows()}>{id => <Checkbox value={id} aria-label={id} />}</For>
    </CheckboxGroup>
    <Switch id="flight" checked={enabled()} onCheckedChange={setEnabled} aria-label="Flight mode"
      render={props => <span {...props} />}>{state => state.checked ? "On" : "Off"}</Switch>
    <Checkbox id="cancelled" aria-label="Cancelled" onCheckedChange={(_, details) => details.cancel()} />
  </>
}


export function disclosures(api) {
  const {
    Accordion, AccordionItem, AccordionTrigger, AccordionHeader, AccordionPanel,
    Collapsible, CollapsibleTrigger, CollapsiblePanel,
  } = parts()
  const details = createCollapsibleController()
  const folders = createAccordionController()
  const [open, setOpen] = createSignal(false)
  api.details = details
  api.folders = folders
  api.expand = setOpen
  function Watch() {
    createEffect(open, value => { api.log.push(["effect", value, !!document.querySelector("#same-flush")]) })
    return null
  }
  return <>
    <Accordion id="faq" defaultValue={["one"]} onValueChange={(value, d) => api.log.push([value, d.reason])}>
      <AccordionItem value="one">
        <AccordionHeader><AccordionTrigger id="first">First</AccordionTrigger></AccordionHeader>
        <AccordionPanel id="answer" keepMounted>One</AccordionPanel>
      </AccordionItem>
      <AccordionItem value="two" onOpenChange={(value, d) => api.log.push(["item", value, d.reason])}>
        <AccordionHeader><AccordionTrigger id="second">Second</AccordionTrigger></AccordionHeader>
        <AccordionPanel class="second-answer">Two</AccordionPanel>
      </AccordionItem>
      <AccordionItem value="three" disabled>
        <AccordionHeader><AccordionTrigger id="third">Third</AccordionTrigger></AccordionHeader>
        <AccordionPanel>Three</AccordionPanel>
      </AccordionItem>
      <AccordionItem onOpenChange={(_, d) => d.cancel()}>
        <AccordionHeader><AccordionTrigger id="cancel-open">Cancel</AccordionTrigger></AccordionHeader>
        <AccordionPanel>Four</AccordionPanel>
      </AccordionItem>
    </Accordion>
    <Accordion id="folders" controller={folders} multiple hiddenUntilFound>
      <AccordionItem value="files">
        <AccordionTrigger>Files</AccordionTrigger>
        <AccordionPanel class="files">Local files</AccordionPanel>
      </AccordionItem>
      <AccordionItem value="projects">
        <AccordionTrigger>Projects</AccordionTrigger>
        <AccordionPanel class="projects">Local projects</AccordionPanel>
      </AccordionItem>
    </Accordion>
    <Collapsible controller={details} onOpenChange={(value, d) => api.log.push(["details", value, d.reason])}>
      <CollapsibleTrigger id="details" class={s => s.open ? "is-open" : "is-closed"}
        onClick={() => api.log.push("user click")}>Details</CollapsibleTrigger>
      <CollapsiblePanel class="details" render={props => <section {...props} />}>
        {s => <button id="close-details" onClick={() => details.close()}>{s.open ? "Close" : "Open"}</button>}
      </CollapsiblePanel>
    </Collapsible>
    <Collapsible open={open()} onOpenChange={value => setOpen(value)}>
      <CollapsibleTrigger id="controlled">Controlled</CollapsibleTrigger>
      <CollapsiblePanel id="same-flush">New panel</CollapsiblePanel>
    </Collapsible>
    <Watch />
  </>
}

export function hints(api) {
  const { Tooltip, TooltipTrigger, TooltipContent, TooltipArrow, TooltipShortcut } = parts()
  const shortcut = createTooltipController()
  api.hint = shortcut
  return <>
    <button id="before">Before</button>
    <Tooltip delay={0} closeDelay={0} shortcut="mod+s" onOpenChange={(value, d) => api.log.push([value, d.reason])}>
      <TooltipTrigger id="save" class={s => s.open ? "open" : "closed"}>Save</TooltipTrigger>
      <TooltipContent class="hint" side="bottom" align="start" sideOffset={8}>
        Save your changes <TooltipShortcut />
        <TooltipArrow style={{ width: "8px", height: "4px" }} />
      </TooltipContent>
    </Tooltip>
    <Tooltip type="label" delay={0} closeDelay={0}>
      <TooltipTrigger id="bold"><svg width="10" height="10" aria-hidden="true" /></TooltipTrigger>
      <TooltipContent>Bold</TooltipContent>
    </Tooltip>
    <Tooltip toggleable delay={0} closeDelay={0}>
      <TooltipTrigger id="help">Help</TooltipTrigger>
      <TooltipContent>Read the manual</TooltipContent>
    </Tooltip>
    <Tooltip disabled delay={0}>
      <TooltipTrigger id="disabled">Off</TooltipTrigger>
      <TooltipContent>Disabled</TooltipContent>
    </Tooltip>
    <TooltipTrigger id="copy" controller={shortcut} payload="document">Copy <TooltipShortcut /></TooltipTrigger>
    <Tooltip controller={shortcut} shortcut="mod+c" delay={0} closeDelay={0}>
      <TooltipContent>{s => <span>Copy the {s.payload}</span>}</TooltipContent>
    </Tooltip>
  </>
}

export function lists(api) {
  const {
    Listbox, ListboxItem, ListboxItemIndicator, ListboxItemIcon,
    ListboxGroup, ListboxGroupLabel, ListboxSeparator, Field, FieldLabel, FieldDescription,
  } = parts()
  const list = createListboxController()
  const [name, rename] = createSignal("cheese")
  const [locked, lock] = createSignal(false)
  api.list = list
  api.rename = rename
  api.lock = lock
  return <form>
    <button type="button" id="before">Before</button>
    <Field name="toppings" disabled={locked()}>
      <FieldLabel>Toppings</FieldLabel>
      <Listbox multiple controller={list} defaultValue={["basil"]} onValueChange={(value, d) => api.log.push([value, d.reason])}>
        <ListboxGroup>
          <ListboxGroupLabel>Pantry</ListboxGroupLabel>
          <ListboxItem value="basil" class={s => s.selected ? "active" : "inactive"}>
            <ListboxItemIcon mirror>☘</ListboxItemIcon>Basil<ListboxItemIndicator>✓</ListboxItemIndicator>
          </ListboxItem>
          <ListboxItem value={name()}>Cheese<ListboxItemIndicator keepMounted>✓</ListboxItemIndicator></ListboxItem>
        </ListboxGroup>
        <ListboxSeparator />
        <ListboxGroup>
          <ListboxGroupLabel>Vegetables</ListboxGroupLabel>
          <ListboxItem value="olive" disabled>Olive</ListboxItem>
          <ListboxItem value="onion" render={props => <li {...props} />}>Onion</ListboxItem>
          <ListboxItem value="tomato">Tomato</ListboxItem>
        </ListboxGroup>
      </Listbox>
      <FieldDescription>Choose your favourites.</FieldDescription>
    </Field>
    <Listbox id="virtual" aria-label="Languages" virtualFocus activation="manual" loop={false} defaultValue="en">
      <ListboxItem value="en">English</ListboxItem>
      <ListboxItem value="jp">Japanese</ListboxItem>
      <ListboxItem value="it">Italian</ListboxItem>
    </Listbox>
    <Listbox id="rtl-list" aria-label="Pages" dir="rtl" orientation="horizontal" deselectable
      items={["One", "Two", "Three"]} defaultValue="One" />
    <button id="restore" type="reset">Reset</button>
  </form>
}

export function dataLists(api) {
  const { Listbox, ListboxItems } = parts()
  const [items, changeItems] = createStore([
    { value: "a", label: "Alpha", disabled: false },
    { value: "b", label: "Beta" },
  ])
  const [picked, choose] = createStore({ ids: ["ink"] })
  const [multiple, setMultiple] = createSignal(false)
  api.multiple = setMultiple
  api.items = changeItems
  api.choose = choose
  return <form>
    <Listbox id="data" aria-label="Letters" items={items} onValueChange={v => api.log.push(v)} />
    <Listbox id="manual" aria-label="Custom letters" render={props => <ul {...props} />}>
      <ListboxItems items={items} />
    </Listbox>
    <Listbox id="materials" aria-label="Materials" name="materials" multiple value={picked.ids}
      items={[
        { type: "group", label: "Stationery", items: [
          { value: "ink", label: "Ink" },
          { value: "paper", label: "Paper" },
        ] },
        { type: "separator" },
        { value: "easel", label: "Easel" },
      ]} />
    <Listbox name="choice" id="choice" aria-label="Choice" items={["a", "b"]}
      multiple={multiple()} value={multiple() ? ["a", "b"] : "a"} />
    <Listbox name="object" id="object" aria-label="Object"
      itemToValue={v => v.key} isItemEqualToValue={(item, value) => item.key === value.key}
      items={[{ value: { key: "a" }, label: "One" }, { value: { key: "b" }, label: "Two" }]}
      defaultValue={{ key: "a" }} onValueChange={v => api.log.push(v)} />
  </form>
}

export function radios(api) {
  const {
    RadioGroup, Radio, RadioIndicator, Field, FieldLabel,
    SegmentedControl, SegmentedControlItem, SegmentedControlIndicator,
    Toolbar, ToolbarButton,
  } = parts()
  const size = createRadioGroupController()
  const view = createSegmentedControlController()
  const [disabled, setDisabled] = createSignal(false)
  const [locked, setLocked] = createSignal(false)
  api.size = size
  api.view = view
  api.disable = setDisabled
  api.lock = setLocked
  return <form onSubmit={event => { event.preventDefault(); api.log.push("submitted") }}>
    <button id="before" type="button">Before</button>
    <Field name="size">
      <FieldLabel>Size</FieldLabel>
      <RadioGroup id="size" controller={size} readOnly={locked()} onValueChange={(v,d) => api.log.push([v, d.reason])}>
        <Field disabled={disabled()}>
          <FieldLabel>Small</FieldLabel>
          <Radio value="s"><RadioIndicator>●</RadioIndicator></Radio>
        </Field>
        <Field>
          <FieldLabel>Medium</FieldLabel>
          <Radio value="m"><RadioIndicator>●</RadioIndicator></Radio>
        </Field>
        <Radio disabled value="x">Unavailable</Radio>
        <Radio value="l">Large<RadioIndicator keepMounted /></Radio>
      </RadioGroup>
    </Field>
    <Field name="view">
      <FieldLabel>View</FieldLabel>
      <SegmentedControl controller={view} id="view" defaultValue="list"
        onValueChange={(v,d) => api.log.push([v, d.reason])}>
        <SegmentedControlItem value="list">List</SegmentedControlItem>
        <SegmentedControlItem value="grid">Grid</SegmentedControlItem>
        <SegmentedControlItem value="board" disabled>Board</SegmentedControlItem>
        <SegmentedControlItem value="calendar">Calendar</SegmentedControlItem>
        <SegmentedControlIndicator followHover />
      </SegmentedControl>
    </Field>
    <Toolbar aria-label="Controls" id="tools">
      <ToolbarButton id="layout">Layout</ToolbarButton>
      <SegmentedControl aria-label="Zoom" defaultValue="fit">
        <SegmentedControlItem value="fit">Fit</SegmentedControlItem>
        <SegmentedControlItem value="full">Full</SegmentedControlItem>
      </SegmentedControl>
      <ToolbarButton id="next">Next</ToolbarButton>
    </Toolbar>
    <button type="submit">Submit</button>
    <button id="reset-controls" type="reset">Reset</button>
  </form>
}

export function textInputs(api) {
  const { Field, FieldLabel, FieldDescription, FieldError, InputGroup, Input, InputClear, Textarea } = parts()
  const [value, setValue] = createSignal("")
  const [disabled, setDisabled] = createSignal(false)
  const [area, setArea] = createSignal(true)
  const fixed = createInputController()
  api.fixed = fixed
  api.disable = setDisabled
  api.area = setArea
  return <form onSubmit={event => {event.preventDefault(); api.log.push("submit")}}>
    <Field name="user">
      <FieldLabel>Username</FieldLabel>
      <Input id="user" required value={value()} onValueChange={(next, details) => {
        api.log.push([next, details.reason])
        if (/\d/.test(next)) details.cancel()
        else if (next.length <= 3) setValue(next)
      }} render={props => <input {...props} />} />
      <FieldDescription>Letters, up to three.</FieldDescription>
      <FieldError>Missing user</FieldError>
    </Field>
    <Field name="site" disabled={disabled()}>
      <FieldLabel>Website</FieldLabel>
      <InputGroup id="group">
        {s => <>
          <span id="prefix">https://</span>
          <Input id="site" class={s.filled ? "filled" : "empty"}
            onInput={e => e.stopPropagation()}
            onValueChange={(value, d) => api.log.push(["site", value, d.reason])} />
          <InputClear id="empty" aria-label="Clear website">×</InputClear>
        </>}
      </InputGroup>
    </Field>
    <Field name="notes">
      <FieldLabel>Notes</FieldLabel>
      <Textarea id="notes" defaultValue="Hello" rows={1} autoResize submitShortcut="enter"
        style={{ "max-height": "90px" }} onSubmit={value => api.log.push(["notes", value])} />
    </Field>
    <Input id="fixed" aria-label="Constant" value="abc" controller={fixed} />
    <Textarea id="fixed-area" aria-label="Constant area" value="abc" />
    <Field>
      <FieldLabel>Flexible</FieldLabel>
      <Input id="flexible" render={area() ? props => <textarea {...props} /> : undefined} />
    </Field>
    <button id="go" type="submit" value="go">Submit</button>
    <button id="restore" type="reset">Reset</button>
  </form>
}

export function displays(api) {
  const {
    Avatar, AvatarImage, AvatarFallback, Progress, ProgressTrack, ProgressLabel, ProgressValue, ProgressIndicator,
    Meter, MeterTrack, MeterIndicator, MeterValue, MeterLabel,
  } = parts()
  const [src, setSource] = createSignal()
  const [value, setValue] = createSignal(3)
  api.change = setValue
  api.load = setSource
  return <>
    <Avatar id="ada" onLoadingStatusChange={(status, detail) => api.log.push([status, detail.reason])}>
      <AvatarImage src={src()} alt="Ada Lovelace" referrerpolicy="no-referrer" />
      <AvatarFallback>AL</AvatarFallback>
    </Avatar>
    <Progress id="upload" value={value()} max={12} getValueLabel={v => v == null ? "Loading" : v + " of 12 files"}>
      <ProgressLabel>Upload</ProgressLabel>
      <ProgressTrack><ProgressIndicator /></ProgressTrack>
      <ProgressValue />
    </Progress>
    <Meter id="score" min={1} max={5} value={value() ?? 1}>
      <MeterLabel>Score</MeterLabel>
      <MeterTrack><MeterIndicator /></MeterTrack>
      <MeterValue />
      <MeterValue>{state => state.value + " points"}</MeterValue>
    </Meter>
  </>
}

import { createPaginationController } from "@ui-sdk/core/pagination"

export function pages(api) {
  const {
    Pagination, PaginationList, PaginationItem, PaginationLink, PaginationEllipsis,
    PaginationPrevious, PaginationNext, PaginationFirst, PaginationLast,
  } = parts()
  const control = api.control = createPaginationController()
  const [filter, setFilter] = createSignal("open")
  api.filter = setFilter
  return <>
    <Pagination id="buttons-pages" aria-label="Results" controller={control} total={189} pageSize={10}
      onPageChange={(value, d) => { api.log.push([value, d.reason]); if (value === 4) d.cancel() }}>
      <PaginationFirst>First</PaginationFirst>
      <PaginationPrevious>Back</PaginationPrevious>
      <PaginationList>{({ items }) => <For each={items}>{n =>
        <PaginationItem>{typeof n === "number" ? <PaginationLink page={n} /> : <PaginationEllipsis />}</PaginationItem>
      }</For>}</PaginationList>
      <PaginationNext>Next</PaginationNext>
      <PaginationLast>Last</PaginationLast>
    </Pagination>
    <Pagination id="links" aria-label="Filtered pages" pageCount={3} getHref={n => "#" + filter() + "-" + n}
      onPageChange={(n, d) => { if (n === 3) d.cancel() }}>
      <PaginationPrevious>Previous</PaginationPrevious>
      <PaginationLink page={1} />
      <PaginationLink page={2} render={props => <a {...props} class="router" />} />
      <PaginationLink page={3} />
    </Pagination>
  </>
}

export function helpers(api) {
  const {
    AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription, AlertDialogClose, confirm, createConfirm,
    Field, FieldLabel, FieldDescription, useFieldControl,
  } = parts()
  const ask = api.ask = createConfirm()
  api.shared = confirm
  const [readonly, setReadonly] = createSignal(false)
  api.lock = setReadonly
  function Custom() {
    const scope = useFieldControl()
    if (!scope) return <span>Outside</span>
    const input = scope.props({ id: "project", "data-slot": "custom-input", "aria-describedby": "always" })
    return <input {...input} name={scope.name()} disabled={scope.disabled()} />
  }
  return <>
    <Field name="team" disabled={readonly()}>
      <FieldLabel>Project</FieldLabel>
      <Custom />
      <FieldDescription id="help">Optional</FieldDescription>
    </Field>
    <Custom />
    <AlertDialog controller={ask.controller}>
      <AlertDialogContent>
        <AlertDialogTitle>Proceed</AlertDialogTitle>
        <AlertDialogDescription>Choose one</AlertDialogDescription>
        <AlertDialogClose value="cancel">Cancel</AlertDialogClose>
        <AlertDialogClose value="confirm">Continue</AlertDialogClose>
      </AlertDialogContent>
    </AlertDialog>
  </>
}

import { createNumberInputController } from "@ui-sdk/core/number-input"
import { createPasswordInputController } from "@ui-sdk/core/password-input"
import { createOTPInputController } from "@ui-sdk/core/otp-input"
import { createSliderController } from "@ui-sdk/core/slider"

export function controls(api) {
  const {
    Field, FieldLabel, FieldDescription, NumberInput, NumberInputGroup, NumberInputIncrement, NumberInputDecrement,
    NumberInputScrubArea, NumberInputScrubAreaCursor, NumberInputControl,
    PasswordInput, PasswordInputToggle, PasswordInputControl, OTPInput, OTPInputGroup, OTPInputSlot, OTPInputSeparator,
  } = parts()
  const amount = api.amount = createNumberInputController()
  const pass = api.pass = createPasswordInputController()
  const pin = api.pin = createOTPInputController()
  const [disabled, disable] = createSignal(false)
  api.disable = disable
  return <form>
    <Field name="pass" disabled={disabled()}>
      <FieldLabel>Password</FieldLabel>
      <PasswordInput controller={pass} required defaultValue="foo" onVisibleChange={(v, d) => api.log.push(["visible", v, d.reason])}>
        <PasswordInputControl />
        <PasswordInputToggle aria-label="Reveal">{state => state.visible ? "Hide" : "Show"}</PasswordInputToggle>
      </PasswordInput>
    </Field>
    <Field name="pin">
      <FieldLabel>Code</FieldLabel>
      <OTPInput controller={pin} maxLength={4} defaultValue="12" onValueCommit={(v, d) => api.log.push([v, d.reason])}>
        <OTPInputGroup><OTPInputSlot index={0} /><OTPInputSlot index={1} /></OTPInputGroup>
        <OTPInputSeparator>-</OTPInputSeparator>
        <OTPInputGroup><OTPInputSlot index={2} /><OTPInputSlot index={3} /></OTPInputGroup>
      </OTPInput>
    </Field>
    <Field name="amount">
      <FieldLabel>Amount</FieldLabel>
      <NumberInput controller={amount} defaultValue={3} min={0} max={20} largeStep={5}
        onValueChange={(value, detail) => api.log.push([value, detail.reason])}>
        <NumberInputGroup>
          <NumberInputDecrement aria-label="Decrease">-</NumberInputDecrement>
          <NumberInputControl />
          <NumberInputIncrement aria-label="Increase">+</NumberInputIncrement>
        </NumberInputGroup>
      </NumberInput>
      <FieldDescription>Whole numbers</FieldDescription>
    </Field>
    <NumberInputScrubArea id="drag" controller={amount}>
      Drag<NumberInputScrubAreaCursor>Move</NumberInputScrubAreaCursor>
    </NumberInputScrubArea>
  </form>
}

export function sliders(api) {
  const { Slider, SliderTrack, SliderControl, SliderIndicator, SliderThumb, SliderValue, Field, FieldLabel } = parts()
  const volume = api.volume = createSliderController()
  const price = api.price = createSliderController()
  return <form>
    <Field name="volume">
      <FieldLabel>Volume</FieldLabel>
      <Slider defaultValue={30} controller={volume} step={5} onValueChange={(value, d) => api.log.push([value, d.reason])}>
        <SliderValue />
        <SliderControl>
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb>{state => <b>{state.thumbValue}</b>}</SliderThumb>
          </SliderTrack>
        </SliderControl>
      </Slider>
    </Field>
    <Field name="price">
      <FieldLabel>Price</FieldLabel>
      <Slider defaultValue={[20, 80]} controller={price} minStepsBetweenThumbs={5}>
        <SliderControl>
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb index={0} aria-label="Minimum" />
            <SliderThumb index={1} aria-label="Maximum" />
          </SliderTrack>
        </SliderControl>
        <SliderValue />
      </Slider>
    </Field>
  </form>
}

import { createDrawerController } from "@ui-sdk/core/drawer"
import { createPopoverController } from "@ui-sdk/core/popover"
import { createHoverCardController } from "@ui-sdk/core/hover-card"

export function popupParts(api) {
  const {
    Popover, PopoverTrigger, PopoverContent, PopoverTitle, PopoverDescription, PopoverClose, PopoverShortcut, PopoverArrow,
    HoverCard, HoverCardTrigger, HoverCardContent, HoverCardArrow,
  } = parts()
  const control = api.control = createPopoverController()
  const card = api.card = createHoverCardController()
  return <>
    <HoverCardTrigger controller={card} id="preview" href="#ada" payload="Ada">@ada</HoverCardTrigger>
    <HoverCard controller={card} delay={0} closeDelay={0}>
      <HoverCardContent id="profile" side="bottom">
        {state => <><HoverCardArrow /><b>{state.payload}</b></>}
      </HoverCardContent>
    </HoverCard>
    <PopoverTrigger controller={control} shortcut="mod+k" payload="One" id="launch">
      Open <PopoverShortcut />
    </PopoverTrigger>
    <Popover controller={control} onOpenChange={(open, details) => api.log.push([open, details.reason])}>
      <PopoverContent id="outer" side="bottom">
        {state => <>
          <PopoverArrow />
          <PopoverTitle>Options</PopoverTitle>
          <PopoverDescription>Choose a setting</PopoverDescription>
          <b>{state.payload}</b>
          <Popover>
            <PopoverTrigger id="inside">More</PopoverTrigger>
            <PopoverContent id="inner"><PopoverTitle>More</PopoverTitle><input id="more" /></PopoverContent>
          </Popover>
          <PopoverClose>Close</PopoverClose>
        </>}
      </PopoverContent>
    </Popover>
  </>
}

export function sheets(api) {
  const {
    Drawer, DrawerBackdrop, DrawerTrigger, DrawerTitle, DrawerDescription, DrawerOutlet,
    DrawerContent, DrawerHandle, DrawerShortcut, DrawerClose,
  } = parts()
  const drawer = api.drawer = createDrawerController()
  return <>
    <DrawerOutlet controller={drawer} id="shell" class={s => s.open ? "open" : "closed"}>Shell</DrawerOutlet>
    <DrawerTrigger controller={drawer} id="launch" payload="Ada" shortcut="mod+g">Edit <DrawerShortcut /></DrawerTrigger>
    <Drawer controller={drawer} snapPoints={[0.25, 1]} modalAbove={0.25} driver="pointer"
      onSnapPointChange={(value, detail) => api.log.push([value, detail.reason])}>
      <DrawerBackdrop />
      <DrawerContent id="sheet" style={{ height: "100vh" }}>
        {state => <>
          <DrawerHandle aria-label="Resize">Drag</DrawerHandle>
          <DrawerTitle>Edit profile</DrawerTitle>
          <DrawerDescription>Update your details</DrawerDescription>
          <span id="who">{state.payload}</span><DrawerClose value="saved">Done</DrawerClose>
        </>}
      </DrawerContent>
    </Drawer>
  </>
}

import { createRatingController } from "@ui-sdk/core/rating"
import { createScrollAreaController } from "@ui-sdk/core/scroll-area"

export function ratings(api) {
  const { Rating, RatingItem, Field, FieldLabel } = parts()
  const control = api.control = createRatingController()
  return <form>
    <Field name="score">
      <FieldLabel>Quality</FieldLabel>
      <Rating controller={control} defaultValue={2.5} step={0.5} deselectable
        onValueChange={(value, { reason }) => api.log.push([value, reason])}>
        <RatingItem style={{ display: "inline-block", width: "30px", height: "30px" }}>
          {state => <b>{state.fill}</b>}
        </RatingItem>
      </Rating>
    </Field>
    <Rating aria-label="Average" readOnly value={4.2} getValueLabel={value => String(value) + " of five"} />
  </form>
}

export function scrolling(api) {
  const { ScrollArea, ScrollAreaViewport, ScrollAreaContent, ScrollAreaScrollbar, ScrollAreaThumb,
    ScrollAreaCorner, ScrollAreaScrollToEnd } = parts()
  const control = api.control = createScrollAreaController()
  return <ScrollArea controller={control} type="auto" style={{ width: "220px", height: "90px" }}>
    <ScrollAreaViewport aria-label="Notes" style={{ height: "90px" }}>
      <ScrollAreaContent><div style={{ height: "600px", width: "500px" }}>Notes</div></ScrollAreaContent>
    </ScrollAreaViewport>
    <ScrollAreaScrollbar style={{ width: "8px" }}><ScrollAreaThumb /></ScrollAreaScrollbar>
    <ScrollAreaScrollbar orientation="horizontal" style={{ height: "8px" }}><ScrollAreaThumb /></ScrollAreaScrollbar>
    <ScrollAreaCorner />
    <ScrollAreaScrollToEnd>Latest</ScrollAreaScrollToEnd>
  </ScrollArea>
}

export function dates(api) {
  const { Field, FieldLabel, DateInput, TimeInput, DateInputSegment } = parts()
  const [value, setValue] = createSignal("09:30")
  return <form>
    <Field name="start">
      <FieldLabel>Start</FieldLabel>
      <DateInput locale="en-US" onValueChange={(value, { reason }) => api.log.push([value, reason])} />
    </Field>
    <TimeInput aria-label="At" locale="en-US" name="time" hourCycle={24} value={value()} onValueChange={setValue} />
    <DateInput defaultValue="2026-11-02" locale="en-US" aria-label="Other">
      {state => <For each={state.segments} keyed={item => item.key}>{item =>
        <DateInputSegment class={"part-" + item().type} segment={item()} />
      }</For>}
    </DateInput>
  </form>
}

export function colors(api) {
  const {
    Field, FieldLabel, ColorPicker, ColorPickerArea, ColorPickerAreaThumb, ColorPickerAreaCanvas,
    ColorPickerInput, ColorPickerChannelInput, ColorPickerEyeDropper, ColorPickerSlider,
    ColorPickerSliderThumb, ColorPickerSwatch, ColorPickerSwatches, ColorPickerSwatchItem,
  } = parts()
  return <form>
    <Field name="accent">
      <FieldLabel>Accent</FieldLabel>
      <ColorPicker defaultValue="#112233" onValueChange={(_, { reason }) => api.log.push(reason)}>
        <ColorPickerArea style={{ width: "90px", height: "90px" }}>
          <ColorPickerAreaCanvas /><ColorPickerAreaThumb />
        </ColorPickerArea>
        <ColorPickerInput id="rgb" aria-label="Color" />
        <ColorPickerChannelInput channel="hue" aria-label="Hue" />
        <ColorPickerSlider channel="hue"><ColorPickerSliderThumb /></ColorPickerSlider>
        <ColorPickerEyeDropper>Sample</ColorPickerEyeDropper>
        <ColorPickerSwatch />
        <ColorPickerSwatches aria-label="Presets">
          <ColorPickerSwatchItem value="#112233">First</ColorPickerSwatchItem>
          <ColorPickerSwatchItem value="#cc3300">Second</ColorPickerSwatchItem>
        </ColorPickerSwatches>
      </ColorPicker>
    </Field>
  </form>
}

export function panels(api) {
  const { Resizable, ResizablePanel, ResizableHandle } = parts()
  return <Resizable style={{ width: "700px", height: "100px" }} onLayoutCommit={(_, { reason }) => api.log.push(reason)}>
    <ResizablePanel id="left" defaultSize={25} collapsible minSize={10}>First</ResizablePanel>
    <ResizableHandle id="move" aria-label="Resize sidebar" style={{ width: "4px" }} />
    <ResizablePanel id="right">Second</ResizablePanel>
  </Resizable>
}

export function events() {
  const {
    Timeline, TimelineItem, TimelineMarker, TimelineTime, TimelineConnector,
    TimelineTitle, TimelineDescription, Waterfall, WaterfallHeaderRow, WaterfallColumnHeader,
    WaterfallAxis, WaterfallMark, WaterfallRow, WaterfallRowHeader, WaterfallCell, WaterfallBar,
  } = parts()
  const items = [{ label: "Boot", value: "a", start: 0, duration: 90,
    children: [{ label: "Download", value: "b", start: 25, duration: 40 }] }]
  return <>
    <Timeline aria-label="Delivery">
      <TimelineItem value="sent" status="current">
        <TimelineMarker /><TimelineConnector />
        <TimelineTime datetime="2026-03-31">Tuesday</TimelineTime>
        <TimelineTitle>Shipped</TimelineTitle>
        <TimelineDescription>A parcel</TimelineDescription>
      </TimelineItem>
      <TimelineItem value="arrived" status="upcoming"><TimelineTitle>Arrived</TimelineTitle></TimelineItem>
    </Timeline>
    <Waterfall id="trace" aria-label="Requests" defaultExpanded={["a"]} items={items} />
    <Waterfall aria-label="Custom" items={items}>
      <WaterfallHeaderRow><WaterfallColumnHeader>Time</WaterfallColumnHeader><WaterfallAxis maxTicks={5} /></WaterfallHeaderRow>
      <WaterfallMark time={30} />
      <WaterfallRow value="a"><WaterfallRowHeader>Boot</WaterfallRowHeader><WaterfallCell>200</WaterfallCell><WaterfallBar /></WaterfallRow>
    </Waterfall>
  </>
}

export function cropping(api) {
  const {
    ImageCropper, ImageCropperViewport, ImageCropperImage, ImageCropperSelection, ImageCropperGrid,
    ImageCropperHandle, ImageCropperZoom, ImageCropperRotate, ImageCropperFlip,
  } = parts()
  const source = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="red"/></svg>')
  return <ImageCropper src={source} aria-label="Photo" mode="box" onCropCommit={(_, d) => api.log.push(d.reason)}>
    <ImageCropperViewport style={{ width: "300px", height: "200px" }}>
      <ImageCropperImage alt="Red" />
      <ImageCropperSelection aria-label="Crop">
        <ImageCropperGrid /><ImageCropperHandle position="nw" />
      </ImageCropperSelection>
    </ImageCropperViewport>
    <ImageCropperZoom aria-label="Zoom" />
    <ImageCropperRotate id="rotate">Rotate</ImageCropperRotate>
    <ImageCropperFlip id="flip">Flip</ImageCropperFlip>
  </ImageCropper>
}

export function calendar(api) {
  const { Calendar } = parts()
  return <Calendar locale="en-US" defaultValue="2026-10-16" showOutsideDays={false}
    onValueChange={value => api.log.push(value)} />
}

export function carousel() {
  const { Carousel, CarouselViewport, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } = parts()
  return <Carousel aria-label="Samples">
    <CarouselViewport style={{ width: "200px", overflow: "hidden" }}>
      <CarouselContent style={{ display: "flex" }}>
        <CarouselItem style={{ flex: "0 0 200px" }}>One</CarouselItem>
        <CarouselItem style={{ flex: "0 0 200px" }}>Two</CarouselItem>
      </CarouselContent>
    </CarouselViewport>
    <CarouselPrevious>Previous</CarouselPrevious>
    <CarouselNext id="advance">Next</CarouselNext>
  </Carousel>
}

export function datePicker(api) {
  const { DatePicker } = parts()
  return <form>
    <DatePicker name="trip" defaultValue="2026-10-16" locale="en-US" today="2026-10-01"
      onValueChange={value => api.log.push(value)} />
  </form>
}

export function navigationMenu() {
  const { NavigationMenu, NavigationMenuList, NavigationMenuItem, NavigationMenuTrigger,
    NavigationMenuContent, NavigationMenuLink, NavigationMenuViewport } = parts()
  return <NavigationMenu aria-label="Main" openOnHover={false}>
    <NavigationMenuList>
      <NavigationMenuItem value="products">
        <NavigationMenuTrigger id="products">Products</NavigationMenuTrigger>
        <NavigationMenuContent><NavigationMenuLink href="/analytics">Analytics</NavigationMenuLink></NavigationMenuContent>
      </NavigationMenuItem>
    </NavigationMenuList>
    <NavigationMenuViewport />
  </NavigationMenu>
}

export function customParts() {
  const { createParts, PartAttributesProvider } = parts()
  const { Root, List, Tab, Panel } = createParts(tabsPrimitive, {
    root: "section", list: "div", tab: "button", panel: "article",
  })
  return <PartAttributesProvider primitive={tabsPrimitive}
    attributes={(slot, props) => ({ ...props, "data-theme": slot })}>
    <Root defaultValue="first">
      <List aria-label="Custom">
        <Tab value="first">First</Tab>
        <Tab value="second">Second</Tab>
      </List>
      <Panel value="first">One</Panel>
      <Panel value="second">Two</Panel>
    </Root>
  </PartAttributesProvider>
}
