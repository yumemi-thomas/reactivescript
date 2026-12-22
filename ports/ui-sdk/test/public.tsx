// Check the published declaration surface. A type widened to any also fails
// the corresponding @ts-expect-error case.
import {
  Tabs, createTabsController, Toggle, ToggleGroup, createToggleGroupController, Listbox,
  DialogContent, TooltipContent, Button, Slider, createSliderController, PasswordInputControl,
  NumberInputControl, PaginationLink, createConfirm,
} from "@rx-ports/ui-sdk"

const tabs = createTabsController<"a" | "b">()
tabs.select("a")
// @ts-expect-error not one of the tab values
tabs.select("c")
const group = createToggleGroupController<"a" | "b">()
// @ts-expect-error the group carries the same union
group.setValue(["c"])
const scale = createSliderController<number[]>()
scale.setValue([1, 2])
// @ts-expect-error this controller belongs to a range
scale.setValue(1)
const ask = createConfirm<{ title: string }>()
// @ts-expect-error the payload is typed
ask({ title: 42 })

const valid = <>
  <Tabs controller={tabs} defaultValue="a" />
  <ToggleGroup controller={group} />
  <Button onClick={[(_, e, d) => d.source, 5]} />
  <Toggle>{state => state.pressed ? "on" : "off"}</Toggle>
  <Toggle render={(props, state) => <span {...props}>{String(state.pressed)}</span>} />
  <Slider defaultValue={[10, 80]} onValueChange={value => value.join()} />
  <Listbox<{ id: string }, true> multiple itemToValue={row => row.id} onValueChange={value => value.map(row => row.id)} />
  <DialogContent<{ note: string }>>{state => state.payload?.note}</DialogContent>
  <TooltipContent<{ count: number }>>{state => state.payload?.count}</TooltipContent>
</>

const invalid = <>
  {/* @ts-expect-error native buttons do not have a pressed option */}
  <Button pressed />
  {/* @ts-expect-error wrong type for an ordinal */}
  <PaginationLink page="3" />
  {/* @ts-expect-error the field owns this property */}
  <PasswordInputControl type="text" />
  {/* @ts-expect-error number inputs receive readOnly on the root */}
  <NumberInputControl readonly />
  {/* @ts-expect-error typed child state */}
  <Toggle>{state => state.missing}</Toggle>
  {/* @ts-expect-error typed render state */}
  <Toggle render={(_, state) => state.missing} />
  {/* @ts-expect-error default payload is unknown */}
  <TooltipContent>{state => state.payload.missing}</TooltipContent>
</>
export { valid, invalid }
