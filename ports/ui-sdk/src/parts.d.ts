// Adapted from packages/solid/src/use-primitive.tsx and the component declarations, see NOTICE.
import type { JSX } from "@solidjs/web"
import type * as Buttons from "@ui-sdk/core/button"
import type * as Separators from "@ui-sdk/core/separator"
import type * as Tabs from "@ui-sdk/core/tabs"
import type * as Toggles from "@ui-sdk/core/toggle"
import type * as Toolbars from "@ui-sdk/core/toolbar"

export type PartProps<Tag extends keyof JSX.IntrinsicElements, State = {}> =
  Omit<JSX.IntrinsicElements[Tag], "class" | "style" | "children"> & {
    class?: JSX.ClassValue | ((state: State) => JSX.ClassValue)
    style?: JSX.CSSProperties | string | ((state: State) => JSX.CSSProperties | string | undefined)
    render?: (props: Record<string, any>, state: State) => JSX.Element
    children?: JSX.Element | ((state: State) => JSX.Element)
  }

type ElementProps<Tag extends keyof JSX.IntrinsicElements, State, Named = {}> =
  Named & Omit<PartProps<Tag, State>, keyof Named>

type ClickEvent = Parameters<JSX.EventHandler<HTMLElement, MouseEvent>>[0]
type ClickHandlers = {
  handler(event: ClickEvent, details: Buttons.ButtonActionDetails): unknown
  bound(data: any, event: ClickEvent, details: Buttons.ButtonActionDetails): unknown
}
export type ButtonProps = Omit<PartProps<"button", Buttons.ButtonState>, "type" | "onClick"> &
  Buttons.ButtonOptions & {
    onClick?: ClickHandlers["handler"] | { 0: ClickHandlers["bound"]; 1: any }
  }
export type SeparatorProps = ElementProps<"div", Separators.SeparatorState, Separators.SeparatorOptions>

export type ToggleProps = Toggles.ToggleOptions &
  Omit<PartProps<"button", Toggles.ToggleState>, "value" | "defaultValue" | "type" | "onChange" | "onSelect">
export type ToggleGroupProps<T extends string = string> = Toggles.ToggleGroupOptions<T> &
  Omit<PartProps<"div", Toggles.ToggleGroupState<T>>, "defaultValue" | "onChange" | "onSelect">
export type ToggleIconProps = ElementProps<"span", Toggles.ToggleIconState, Toggles.ToggleIconProps>

export type TabsProps<T extends string = string> = ElementProps<"div", Tabs.TabsState<T>, Tabs.TabsOptions<T>>
export type TabsListProps = PartProps<"div", Tabs.TabsListState>
export type TabsTabProps = ElementProps<"button", Tabs.TabsTabState, Tabs.TabsTabProps>
export type TabsTabIconProps = ElementProps<"span", Tabs.TabsTabIconState, Tabs.TabsTabIconProps>
export type TabsIndicatorProps = ElementProps<"span", Tabs.TabsIndicatorState, Tabs.TabsIndicatorProps>
export type TabsPanelProps = ElementProps<"div", Tabs.TabsPanelState, Tabs.TabsPanelProps>

export type ToolbarProps = ElementProps<"div", Toolbars.ToolbarState, Toolbars.ToolbarOptions>
export type ToolbarGroupProps = ElementProps<"div", Toolbars.ToolbarGroupState, Toolbars.ToolbarGroupProps>
export type ToolbarButtonProps = ElementProps<"button", Toolbars.ToolbarButtonState, Toolbars.ToolbarButtonProps>
export type ToolbarInputProps = ElementProps<"input", Toolbars.ToolbarInputState, Toolbars.ToolbarInputProps>
export type ToolbarLinkProps = PartProps<"a", Toolbars.ToolbarLinkState>
export type ToolbarSeparatorProps = PartProps<"div", Toolbars.ToolbarSeparatorState>


import type * as Dialogs from "@ui-sdk/core/dialog"

export type DialogProps = Dialogs.DialogOptions & { children?: JSX.Element }
export type DialogTriggerProps = Omit<PartProps<"button", Dialogs.DialogTriggerState>, "value" | "onChange"> & Dialogs.DialogTriggerProps
export type DialogBackdropProps = PartProps<"div", Dialogs.DialogBackdropState>
export type DialogContentProps<Payload = unknown> = PartProps<"div", Dialogs.DialogContentState<Payload>> & Dialogs.DialogContentProps
export type DialogViewportProps = PartProps<"div", Dialogs.DialogViewportState> & Dialogs.DialogViewportProps
export type DialogTitleProps = PartProps<"h2">
export type DialogDescriptionProps = PartProps<"p">
export type DialogCloseProps = ElementProps<"button", Dialogs.DialogCloseState, Dialogs.DialogCloseProps>
export type DialogShortcutProps = ElementProps<"span", Dialogs.DialogShortcutState, Dialogs.DialogShortcutProps>
export type AlertDialogProps = Dialogs.AlertDialogOptions & { children?: JSX.Element }
export type AlertDialogTriggerProps = Omit<PartProps<"button", Dialogs.AlertDialogTriggerState>, "value" | "onChange"> & Dialogs.AlertDialogTriggerProps


import type * as Fields from "@ui-sdk/core/field"
import type * as Checkboxes from "@ui-sdk/core/checkbox"
import type * as Switches from "@ui-sdk/core/switch"
import type { LabelOptions } from "@ui-sdk/core/label"

export type FieldProps = Fields.FieldOptions & PartProps<"div", Fields.FieldState>
export type FieldControlProps = PartProps<"input", Fields.FieldState>
export type FieldLabelProps = PartProps<"label", Fields.FieldState>
export type FieldDescriptionProps = PartProps<"p", Fields.FieldDescriptionState>
export type FieldErrorProps = ElementProps<"div", Fields.FieldErrorState, Fields.FieldErrorProps>
export type FieldSetProps = ElementProps<"fieldset", Fields.FieldSetState, Fields.FieldSetOptions>
export type FieldLegendProps = PartProps<"legend", Fields.FieldSetState>
export type FieldGroupProps = PartProps<"div">
export type LabelProps = LabelOptions & PartProps<"label">

type ButtonControl<State> = Omit<PartProps<"button", State>, "value" | "name" | "form" | "onChange" | "onSelect">
export type SwitchProps = Switches.SwitchOptions & ButtonControl<Switches.SwitchState>
export type SwitchThumbProps = PartProps<"span", Switches.SwitchThumbState>
export type CheckboxProps = Omit<Checkboxes.CheckboxOptions, "group"> & ButtonControl<Checkboxes.CheckboxState>
export type CheckboxIndicatorProps = ElementProps<"span", Checkboxes.CheckboxIndicatorState, Checkboxes.CheckboxIndicatorProps>
export type CheckboxGroupProps<T extends string = string> = Checkboxes.CheckboxGroupOptions<T> &
  Omit<PartProps<"div", Checkboxes.CheckboxGroupState>, "onChange" | "onSelect">


import type * as Accordions from "@ui-sdk/core/accordion"
import type * as Collapsibles from "@ui-sdk/core/collapsible"
import type * as Tooltips from "@ui-sdk/core/tooltip"

export type AccordionProps<T extends string = string> = ElementProps<"div", Accordions.AccordionState<T>, Accordions.AccordionOptions<T>>
export type AccordionItemProps = ElementProps<"div", Accordions.AccordionItemState, Accordions.AccordionItemProps>
export type AccordionHeaderProps = ElementProps<"h3", Accordions.AccordionHeaderState, Accordions.AccordionHeaderProps>
export type AccordionTriggerProps = ElementProps<"button", Accordions.AccordionTriggerState, Accordions.AccordionTriggerProps>
export type AccordionPanelProps = ElementProps<"div", Accordions.AccordionPanelState, Accordions.AccordionPanelProps>

export type CollapsibleProps = ElementProps<"div", Collapsibles.CollapsibleState, Collapsibles.CollapsibleOptions>
export type CollapsibleTriggerProps = ElementProps<"button", Collapsibles.CollapsibleTriggerState, Collapsibles.CollapsibleTriggerProps>
export type CollapsiblePanelProps = ElementProps<"div", Collapsibles.CollapsiblePanelState, Collapsibles.CollapsiblePanelProps>

export type TooltipProps = Tooltips.TooltipOptions & { children?: JSX.Element }
export type TooltipTriggerProps = Omit<PartProps<"button", Tooltips.TooltipTriggerState>, "value" | "defaultValue" | "onChange"> & Tooltips.TooltipTriggerProps
export type TooltipContentProps<Payload = unknown> = ElementProps<"div", Tooltips.TooltipContentState<Payload>, Tooltips.TooltipContentProps>
export type TooltipArrowProps = PartProps<"div", Tooltips.TooltipArrowState>
export type TooltipShortcutProps = ElementProps<"span", Tooltips.TooltipShortcutState, Tooltips.TooltipShortcutProps>

import type * as Lists from "@ui-sdk/core/listbox"

type ListClashing = "value" | "onChange" | "onSelect"
export type ListboxProps<T = string, Multiple extends boolean | undefined = false> =
  Omit<PartProps<"div", Lists.ListboxState>, ListClashing | keyof Lists.ListboxOptions> &
  Omit<Lists.ListboxOptions<T, Multiple>, never>
export type ListboxItemProps<T = string> = Omit<PartProps<"div", Lists.ListboxItemState>, ListClashing> &
  Lists.ListboxItemProps<T> & { keywords?: string[] }
export type ListboxItemIndicatorProps = ElementProps<"span", Lists.ListboxItemIndicatorState, Lists.ListboxItemIndicatorProps>
export type ListboxItemIconProps = ElementProps<"span", Lists.ListboxItemIconState, Lists.ListboxItemIconProps>
export type ListboxGroupProps = PartProps<"div">
export type ListboxGroupLabelProps = PartProps<"div">
export type ListboxSeparatorProps = PartProps<"div">
export type ListboxItemsProps = { items: Lists.ListData<unknown> }
export type ListboxRowProps = { entry: string | Lists.ListItem<unknown> }

import type * as Radios from "@ui-sdk/core/radio"
import type * as Segments from "@ui-sdk/core/segmented-control"

export type RadioGroupProps<T extends string = string> = Radios.RadioGroupOptions<T> &
  Omit<PartProps<"div", Radios.RadioGroupState>, "onChange" | "onSelect">
export type RadioProps = Radios.RadioProps & Omit<PartProps<"button", Radios.RadioState>, "value" | "onSelect">
export type RadioIndicatorProps = ElementProps<"span", Radios.RadioIndicatorState, Radios.RadioIndicatorProps>

export type SegmentedControlProps<T extends string = string> = Segments.SegmentedControlOptions<T> &
  Omit<PartProps<"div", Segments.SegmentedControlState>, "onChange" | "onSelect">
export type SegmentedControlItemProps = Segments.SegmentedControlItemProps &
  Omit<PartProps<"button", Segments.SegmentedControlItemState>, "value" | "onSelect">
export type SegmentedControlIndicatorProps = ElementProps<"span", Segments.SegmentedControlIndicatorState, Segments.SegmentedControlIndicatorProps>

import type * as Inputs from "@ui-sdk/core/input"

export type InputProps = Inputs.InputOptions & Omit<PartProps<"input", Inputs.InputState>, "value" | "defaultValue">
export type TextareaProps = Inputs.TextareaOptions & Omit<PartProps<"textarea", Inputs.TextareaState>, "value" | "defaultValue" | "onSubmit">
export type InputGroupProps = Inputs.InputGroupOptions & PartProps<"div", Inputs.InputGroupState>
export type InputClearProps = PartProps<"button", Inputs.InputGroupState>

export type StateOf<Props> = Props extends { render?: (props: any, state: infer State) => unknown } ? State : never

import type * as Avatars from "@ui-sdk/core/avatar"
import type * as Meters from "@ui-sdk/core/meter"
import type * as ProgressBars from "@ui-sdk/core/progress"

export type AvatarProps = ElementProps<"span", Avatars.AvatarState, Avatars.AvatarOptions>
export type AvatarImageProps = PartProps<"img", Avatars.AvatarState>
export type AvatarFallbackProps = ElementProps<"span", Avatars.AvatarState, Avatars.AvatarFallbackProps>
export type MeterProps = ElementProps<"div", Meters.MeterState, Meters.MeterOptions>
export type MeterTrackProps = PartProps<"div", Meters.MeterState>
export type MeterLabelProps = PartProps<"span", Meters.MeterState>
export type MeterValueProps = PartProps<"span", Meters.MeterValueState>
export type ProgressProps = ElementProps<"div", ProgressBars.ProgressState, ProgressBars.ProgressOptions>
export type ProgressTrackProps = PartProps<"div", ProgressBars.ProgressState>
export type ProgressLabelProps = PartProps<"span", ProgressBars.ProgressState>
export type ProgressValueProps = PartProps<"span", ProgressBars.ProgressValueState>

import type * as Pages from "@ui-sdk/core/pagination"

export type PaginationProps = ElementProps<"nav", Pages.PaginationState, Pages.PaginationOptions>
export type PaginationListProps = PartProps<"ul", Pages.PaginationState>
export type PaginationItemProps = PartProps<"li">
export type PaginationLinkProps = ElementProps<"a", Pages.PaginationLinkState, Pages.PaginationLinkProps>
export type PaginationStepProps = PartProps<"a", Pages.PaginationStepState>
export type PaginationEllipsisProps = PartProps<"span">
export type PaginationRangeOptions = Pages.PaginationRangeOptions

import type * as Passwords from "@ui-sdk/core/password-input"
import type * as Numbers from "@ui-sdk/core/number-input"
import type * as Codes from "@ui-sdk/core/otp-input"
import type * as Sliders from "@ui-sdk/core/slider"

type DivControl<State> = Omit<PartProps<"div", State>, "defaultValue" | "onChange" | "onSelect">
type TextControl<State> = Omit<PartProps<"input", State>, "value" | "defaultValue" | "children" | "readonly">

export type PasswordInputProps = Passwords.PasswordInputOptions & DivControl<Passwords.PasswordInputState>
export type PasswordInputControlProps = Omit<TextControl<Passwords.PasswordInputState>,
  "type" | "name" | "form" | "required" | "disabled" | "autocomplete">
export type PasswordInputToggleProps = PartProps<"button", Passwords.PasswordInputState>
export type NumberInputProps = Numbers.NumberInputOptions & DivControl<Numbers.NumberInputState>
export type NumberInputControlProps = TextControl<Numbers.NumberInputState>
export type NumberInputButtonProps = ElementProps<"button", Numbers.NumberInputButtonState, Numbers.NumberInputButtonProps>
export type NumberInputGroupProps = PartProps<"div", Numbers.NumberInputState>
export type NumberInputScrubAreaProps = ElementProps<"span", Numbers.NumberInputState, Numbers.NumberInputScrubAreaProps>
export type NumberInputScrubAreaCursorProps = PartProps<"span", Numbers.NumberInputState>
export type OTPInputProps = Codes.OTPInputOptions & DivControl<Codes.OTPInputState> &
  Pick<JSX.IntrinsicElements["input"], "id" | "autofocus" | "aria-label" | "aria-labelledby" | "aria-describedby" |
    "aria-invalid" | "aria-busy" | "aria-required" | "aria-errormessage" | "aria-details">
export type OTPInputSlotProps = Codes.OTPInputSlotProps & DivControl<Codes.OTPInputSlotState>
export type OTPInputGroupProps = PartProps<"div", Codes.OTPInputState>

export type SliderProps<Value extends number | number[] = number | number[]> = Sliders.SliderOptions<Value> & DivControl<Sliders.SliderState>
export type SliderPartProps = PartProps<"div", Sliders.SliderState>
export type SliderThumbProps = Sliders.SliderThumbProps & DivControl<Sliders.SliderThumbState>
export type SliderValueProps = PartProps<"output", Sliders.SliderValueState>

import type * as Hovers from "@ui-sdk/core/hover-card"
import type * as Popovers from "@ui-sdk/core/popover"
import type * as Drawers from "@ui-sdk/core/drawer"

export type HoverCardProps = Hovers.HoverCardOptions & { children?: JSX.Element }
export type HoverCardTriggerProps = ElementProps<"a", Hovers.HoverCardTriggerState, Hovers.HoverCardTriggerProps>
export type HoverCardContentProps<Payload = unknown> = ElementProps<"div", Hovers.HoverCardContentState<Payload>, Hovers.HoverCardContentProps>
export type HoverCardArrowProps = PartProps<"div", Hovers.HoverCardArrowState>

type PopupButton<State, Trigger> = Omit<PartProps<"button", State>, "value" | "onChange"> & Trigger
export type PopoverProps = Popovers.PopoverOptions & { children?: JSX.Element }
export type PopoverTriggerProps = PopupButton<Popovers.PopoverTriggerState, Popovers.PopoverTriggerProps>
export type PopoverContentProps<Payload = unknown> = ElementProps<"div", Popovers.PopoverContentState<Payload>, Popovers.PopoverContentProps>
export type PopoverArrowProps = PartProps<"div", Popovers.PopoverArrowState>
export type PopoverCloseProps = PartProps<"button">
export type PopoverShortcutProps = ElementProps<"span", Popovers.PopoverShortcutState, Popovers.PopoverShortcutProps>

export type DrawerProps = Drawers.DrawerOptions & { children?: JSX.Element }
export type DrawerTriggerProps = PopupButton<Dialogs.DialogTriggerState, Drawers.DrawerTriggerProps>
export type DrawerContentProps<Payload = unknown> = ElementProps<"div", Drawers.DrawerContentState<Payload>, Drawers.DrawerContentProps>
export type DrawerBackdropProps = PartProps<"div", Drawers.DrawerBackdropState>
export type DrawerHandleProps = PartProps<"button", Drawers.DrawerHandleState>
export type DrawerOutletProps = ElementProps<"div", Drawers.DrawerOutletState, Drawers.DrawerOutletProps>

import type * as Scroll from "@ui-sdk/core/scroll-area"
import type * as Ratings from "@ui-sdk/core/rating"

export type ScrollAreaProps = ElementProps<"div", Scroll.ScrollAreaState, Scroll.ScrollAreaOptions>
export type ScrollAreaPartProps = PartProps<"div", Scroll.ScrollAreaState>
export type ScrollAreaScrollbarProps = ElementProps<"div", Scroll.ScrollAreaScrollbarState, Scroll.ScrollAreaScrollbarProps>
export type ScrollAreaThumbProps = PartProps<"div", Scroll.ScrollAreaThumbState>
export type ScrollAreaCornerProps = PartProps<"div">
export type ScrollAreaScrollToEndProps = PartProps<"button", Scroll.ScrollAreaScrollToEndState>

export type RatingProps = Ratings.RatingOptions & Omit<PartProps<"div", Ratings.RatingState>,
  "onChange" | "onSelect" | "children"> & { children?: JSX.Element }
export type RatingItemProps = PartProps<"span", Ratings.RatingItemState>

import type * as Panels from "@ui-sdk/core/resizable"
import type * as Events from "@ui-sdk/core/timeline"
import type * as Crops from "@ui-sdk/core/image-cropper"
import type * as Dates from "@ui-sdk/core/date-input"
import type * as Times from "@ui-sdk/core/time-input"

export type ResizableProps = ElementProps<"div", Panels.ResizableState, Panels.ResizableOptions>
export type ResizablePanelProps = ElementProps<"div", Panels.ResizablePanelState, Panels.ResizablePanelProps>
export type ResizableHandleProps = ElementProps<"div", Panels.ResizableHandleState, Panels.ResizableHandleProps>
export type TimelineProps = ElementProps<"div", Events.TimelineState, Events.TimelineOptions>
export type TimelineItemProps = ElementProps<"div", Events.TimelineItemState, Events.TimelineItemProps>
export type TimelinePartProps = PartProps<"div", Events.TimelineItemState>
export type TimelineTimeProps = PartProps<"time", Events.TimelineTimeState>
export type ImageCropperProps = ElementProps<"div", Crops.ImageCropperState, Crops.ImageCropperOptions>
export type ImageCropperPartProps = PartProps<"div", Crops.ImageCropperState>
export type ImageCropperImageProps = PartProps<"img", Crops.ImageCropperState>
export type ImageCropperZoomProps = PartProps<"input", Crops.ImageCropperState>
export type ImageCropperRotateProps = PartProps<"button", Crops.ImageCropperState>
export type ImageCropperHandleProps = ElementProps<"div", Crops.ImageCropperHandleState, Crops.ImageCropperHandleProps>
export type ImageCropperFlipProps = ElementProps<"button", Crops.ImageCropperState, Crops.ImageCropperFlipProps>

export type DateInputProps = Dates.DateInputOptions & DivControl<Dates.DateInputState>
export type TimeInputProps = Times.TimeInputOptions & DivControl<Times.TimeInputState>
export type SegmentProps = Omit<PartProps<"input", Dates.DateInputSegmentState>,
  "value" | "defaultValue" | "onSelect"> & { segment: Dates.DateInputSegmentData }

import type * as Colors from "@ui-sdk/core/color-picker"
import type * as Traces from "@ui-sdk/core/waterfall"

export type ColorPickerProps = ElementProps<"div", Colors.ColorPickerState, Colors.ColorPickerOptions>
export type ColorPickerAreaProps = ElementProps<"div", Colors.ColorPickerState, Colors.ColorPickerAreaProps>
export type ColorPickerPartProps = PartProps<"div", Colors.ColorPickerState>
export type ColorPickerCanvasProps = PartProps<"canvas", Colors.ColorPickerState>
export type ColorPickerInputProps = TextControl<Colors.ColorPickerState>
export type ColorPickerChannelInputProps = ColorPickerInputProps & Colors.ColorPickerChannelInputProps
export type ColorPickerSliderProps = ElementProps<"div", Colors.ColorPickerSliderState, Colors.ColorPickerSliderProps>
export type ColorPickerSliderThumbProps = PartProps<"div", Colors.ColorPickerSliderState>
export type ColorPickerEyeDropperProps = PartProps<"button", Colors.ColorPickerState>
export type ColorPickerSwatchItemProps = ElementProps<"button", Colors.ColorPickerSwatchItemState, Colors.ColorPickerSwatchItemProps>

export type WaterfallProps = ElementProps<"div", Traces.WaterfallState, Traces.WaterfallOptions>
export type WaterfallPartProps = PartProps<"div", Traces.WaterfallState>
export type WaterfallAxisProps = ElementProps<"div", Traces.WaterfallAxisState, Traces.WaterfallAxisProps>
export type WaterfallTimeProps = ElementProps<"span", Traces.WaterfallTimeState, Traces.WaterfallTimeProps>
export type WaterfallRowProps = ElementProps<"div", Traces.WaterfallRowState, Traces.WaterfallRowProps>
export type WaterfallRowPartProps = PartProps<"div", Traces.WaterfallRowState>
export type WaterfallIndicatorProps = PartProps<"span", Traces.WaterfallRowState>
export type WaterfallDataItem = Traces.WaterfallDataItem

export type MaybeAccessor<T> = T | (() => T)
export type UseShortcutOptions = import("@ui-sdk/core/shortcuts").ShortcutOptions
export type PreferencesProps = Omit<JSX.HTMLAttributes<HTMLDivElement>, "children"> & {
  preferences: readonly import("@ui-sdk/core").PreferenceLike[]
  nonce?: string
  children?: JSX.Element
}
import type * as Cal from "@ui-sdk/core/calendar"
export type CalendarView = ElementProps<"div", Cal.CalendarState, Cal.CalendarOptions>
export type CalendarHeadingView = ElementProps<"h2", Cal.CalendarHeadingState, {}>
export type CalendarSelectView = ElementProps<"select", Cal.CalendarSelectState, {}>
export type CalendarStepView = ElementProps<"button", Cal.CalendarStepState, {}>
export type CalendarGridView = ElementProps<"table", Cal.CalendarGridState, { offset?: number }>
export type CalendarWeekdayView = ElementProps<"th", Cal.CalendarWeekdayState, { index: number }>
export type CalendarDayView = ElementProps<"td", Cal.CalendarDayState, { value: string }>
export type DayCell = Cal.CalendarGridCell
export type WeekdaysView = Omit<JSX.IntrinsicElements["thead"], "children"> & { children?: (index: number) => JSX.Element }
export type WeeksView = Omit<JSX.IntrinsicElements["tbody"], "children"> & { children?: (cell: Cal.CalendarGridCell) => JSX.Element }
import type * as Trees from "@ui-sdk/core/tree"
import type * as Files from "@ui-sdk/core/file-input"
import type * as Slides from "@ui-sdk/core/carousel"
export type TreeMode = Trees.TreeMode
export type TreeProps<Mode extends Trees.TreeMode = "single"> = ElementProps<"div", Trees.TreeState, Trees.TreeOptions<Mode>>
export type TreeItemView = ElementProps<"div", Trees.TreeItemState, Omit<Trees.TreeItemProps, "parent">>
export type TreeLabelView = ElementProps<"span", Trees.TreeItemState, Trees.TreeItemPartProps>
export type TreeGroupView = ElementProps<"div", Trees.TreeGroupState, Trees.TreeGroupProps>
export type TreeNode = Trees.TreeItemData
export type FileInputView = ElementProps<"div", Files.FileInputState, Files.FileInputOptions>
export type FileInputTriggerView = ElementProps<"button", Files.FileInputState, Files.FileInputTriggerProps>
export type FileInputDropzoneView = ElementProps<"div", Files.FileInputDropzoneState, Files.FileInputDropzoneProps>
export type FileInputListView = ElementProps<"div", Files.FileInputState, {}>
export type FileInputItemView = ElementProps<"div", Files.FileInputItemState, Partial<Files.FileInputItemProps>>
export type FileInputItemRemoveView = ElementProps<"button", Files.FileInputItemRemoveState, Partial<Files.FileInputItemProps>>
export type CarouselView = ElementProps<"div", Slides.CarouselState, Slides.CarouselOptions>
export type CarouselItemView = ElementProps<"div", Slides.CarouselItemState, {}>
export type CarouselViewportView = ElementProps<"div", Slides.CarouselViewportState, {}>
export type CarouselContentView = ElementProps<"div", Slides.CarouselContentState, {}>
export type CarouselStepView = ElementProps<"button", Slides.CarouselStepState, Slides.CarouselControlProps>
export type CarouselIndicatorGroupView = ElementProps<"div", Slides.CarouselIndicatorGroupState, Slides.CarouselControlProps>
export type CarouselIndicatorView = ElementProps<"button", Slides.CarouselIndicatorState, Slides.CarouselIndicatorProps>
export type CarouselPlayToggleView = ElementProps<"button", Slides.CarouselPlayToggleState, Slides.CarouselControlProps>
import type * as Tokens from "@ui-sdk/core/token-input"
export type TokenInputProps = Tokens.TokenInputOptions & { children?: JSX.Element; renderToken?: (token: Tokens.Token) => JSX.Element }
export type TokenEditorView = Omit<PartProps<"div", Tokens.TokenInputEditorState>, "children"> & Tokens.TokenInputEditorProps
export type TokenView = PartProps<"span", Tokens.TokenInputTokenState>
export type TokenRemoveView = PartProps<"span">
export type TokenHost = { id: string; token: Tokens.Token; host: HTMLElement }
import type * as Toasts from "@ui-sdk/core/toast"
export type ToastRegionProps = Omit<PartProps<"section", Toasts.ToastRegionState>, "children"> & Toasts.ToastRegionOptions & { children?: (toast: Toasts.Toast<JSX.Element>, item: Toasts.ToastItem<JSX.Element>) => JSX.Element; container?: import("./popup-host.js").Container }
export type ToastView = PartProps<"li", Toasts.ToastState>
export type ToastTextView = PartProps<"div">
export type ToastProgressView = PartProps<"div", Toasts.ToastProgressState>
export type ToastActionView = ElementProps<"button", Toasts.ToastButtonState, Toasts.ToastActionProps>
export type ToastCloseView = ElementProps<"button", Toasts.ToastButtonState, Toasts.ToastCloseProps>
export type OverlayHostProps = { overlays?: import("@ui-sdk/core/overlays").Overlays; toast?: Omit<ToastRegionProps, "toaster"> }

import type * as NavMenu from "@ui-sdk/core/navigation-menu"
export type NavigationMenuProps<T extends string = string> = NavMenu.NavigationMenuOptions<T> & Omit<PartProps<"nav", NavMenu.NavigationMenuState<T>>, "value" | "defaultValue" | "onChange" | "onSelect">
export type NavListView = ElementProps<"ul", NavMenu.NavigationMenuListState>
export type NavItemView = ElementProps<"li", NavMenu.NavigationMenuItemState, NavMenu.NavigationMenuItemProps>
export type NavTriggerView = ElementProps<"button", NavMenu.NavigationMenuTriggerState, NavMenu.NavigationMenuTriggerProps>
export type NavContentView = ElementProps<"div", NavMenu.NavigationMenuContentState, NavMenu.NavigationMenuContentProps>
export type NavLinkView = ElementProps<"a", NavMenu.NavigationMenuLinkState, NavMenu.NavigationMenuLinkProps>
export type NavLinkIconView = ElementProps<"span", NavMenu.NavigationMenuLinkIconState, NavMenu.NavigationMenuLinkIconProps>
export type NavIndicatorView = ElementProps<"div", NavMenu.NavigationMenuIndicatorState, NavMenu.NavigationMenuIndicatorProps>
export type NavViewportView = ElementProps<"div", NavMenu.NavigationMenuViewportState, NavMenu.NavigationMenuViewportProps>

import type * as PickerDates from "@ui-sdk/core/date-picker"
export type DatePickerView = PickerDates.DatePickerOptions & Omit<PartProps<"div", PickerDates.DatePickerState>, "defaultValue" | "onChange" | "onSelect">
export type PickerInputView = PickerDates.DatePickerInputProps & Omit<PartProps<"input", PickerDates.DatePickerInputState>, "value" | "defaultValue" | "children" | "readonly">
export type PickerContentView = ElementProps<"div", PickerDates.DatePickerContentState, PickerDates.DatePickerContentProps>
export type PickerClearView = Omit<PartProps<"button", PickerDates.DatePickerClearState>, "value" | "defaultValue" | "onChange">
export type PickerTriggerView = Omit<PartProps<"button", PickerDates.DatePickerTriggerState>, "value" | "defaultValue" | "onChange">
export type PickerPresetView = Omit<PartProps<"button", PickerDates.DatePickerPresetState>, "value" | "defaultValue" | "onChange"> & { value: PickerDates.DatePickerValue }
export type PickerHintView = PartProps<"span", PickerDates.DatePickerHintState>

import type * as Menus from "@ui-sdk/core/menu"
export type MenubarView = ElementProps<"div", import("@ui-sdk/core/menubar").MenubarState, import("@ui-sdk/core/menubar").MenubarOptions>
export type MenuProps = Menus.MenuOptions & { children?: JSX.Element }
export type MenuSubProps = Pick<Menus.MenuOptions, "open" | "defaultOpen" | "onOpenChange" | "onOpenChangeComplete" | "loop" | "delay" | "controller" | "debug"> & { children?: JSX.Element }
export type MenuTriggerView = Menus.MenuTriggerProps & Omit<PartProps<"button", Menus.MenuTriggerState>, "value" | "defaultValue" | "onChange" | "onSelect" | "defaultChecked">
export type MenuContextTriggerView = Menus.MenuContextTriggerProps & Omit<PartProps<"div", Menus.MenuContextTriggerState>, "value" | "defaultValue" | "onChange" | "onSelect" | "defaultChecked">
export type MenuItemView = Menus.MenuItemProps & Omit<PartProps<"div", Menus.MenuItemState>, "value" | "defaultValue" | "onChange" | "onSelect" | "defaultChecked">
export type MenuCheckboxItemView = Menus.MenuCheckboxItemProps & Omit<PartProps<"div", Menus.MenuCheckboxItemState>, "value" | "defaultValue" | "onChange" | "onSelect" | "defaultChecked">
export type MenuRadioItemView = Menus.MenuRadioItemProps & Omit<PartProps<"div", Menus.MenuRadioItemState>, "value" | "defaultValue" | "onChange" | "onSelect" | "defaultChecked">
export type MenuItemIconView = Menus.MenuItemIconProps & Omit<PartProps<"span", Menus.MenuItemIconState>, "value" | "defaultValue" | "onChange" | "onSelect" | "defaultChecked">
export type MenuItemIndicatorView = Menus.MenuItemIndicatorProps & Omit<PartProps<"span", Menus.MenuItemIndicatorState>, "value" | "defaultValue" | "onChange" | "onSelect" | "defaultChecked">
export type MenuSubTriggerView = Menus.MenuSubTriggerProps & Omit<PartProps<"div", Menus.MenuTriggerState>, "value" | "defaultValue" | "onChange" | "onSelect" | "defaultChecked">
export type MenuArrowView = PartProps<"div", Menus.MenuArrowState>
export type MenuBlockView = PartProps<"div", {}>
export type MenuShortcutView = PartProps<"span", {}>
export type MenuContentView<Payload = unknown> = ElementProps<"div", Menus.MenuContentState<Payload>, Menus.MenuContentProps>
export type MenuRadioGroupView<T extends string = string> = Menus.MenuRadioGroupProps<T> & Omit<PartProps<"div", Menus.MenuRadioGroupState>, "value" | "defaultValue" | "onChange" | "onSelect">

import type * as Trigger from "@ui-sdk/core/trigger-menu"
export type TriggerMenuProps<T = string> = Trigger.TriggerMenuOptions<T> & { children?: JSX.Element }
export type TriggerItemView<T = string> = Trigger.TriggerMenuItemProps<T> & Omit<PartProps<"div", Trigger.TriggerMenuItemState>, "value" | "defaultValue" | "onChange" | "onSelect">
export type TriggerInputView = ElementProps<"textarea", Trigger.TriggerMenuInputState>
export type TriggerContentView = ElementProps<"div", Trigger.TriggerMenuContentState, Trigger.TriggerMenuContentProps>
export type TriggerListView = ElementProps<"div", Trigger.TriggerMenuContentState>
export type TriggerItemIconView = ElementProps<"span", Trigger.TriggerMenuItemIconState, Trigger.TriggerMenuItemIconProps>
export type TriggerEmptyView = ElementProps<"div", Trigger.TriggerMenuEmptyState>
export type TriggerStatusView = ElementProps<"div", Trigger.TriggerMenuStatusState>
export type TriggerHintView = ElementProps<"span", Trigger.TriggerMenuHintState>

import type * as Cmd from "@ui-sdk/core/command"
export type CommandProps = Cmd.CommandOptions & Omit<PartProps<"div", Cmd.CommandState>, "value" | "defaultValue" | "onChange" | "onSelect">
export type CommandItemView = Cmd.CommandItemProps & Omit<PartProps<"div", Cmd.CommandItemState>, "value" | "defaultValue" | "onChange" | "onSelect">
export type CommandInputView = ElementProps<"input", Cmd.CommandInputState>
export type CommandListView = ElementProps<"div", Cmd.CommandListState>
export type CommandItemIconView = ElementProps<"span", Cmd.CommandItemIconState, Cmd.CommandItemIconProps>
export type CommandItemTextView = ElementProps<"span", Cmd.CommandItemTextState>
export type CommandShortcutView = ElementProps<"span", Cmd.CommandShortcutState, Cmd.CommandShortcutProps>
export type CommandEmptyView = ElementProps<"div", Cmd.CommandEmptyState>
export type CommandStatusView = ElementProps<"div", Cmd.CommandStatusState>

import type * as SelectTypes from "@ui-sdk/core/select"
export type SelectTriggerView = ElementProps<"button", SelectTypes.SelectTriggerState, SelectTypes.SelectTriggerProps>
export type SelectValueView = ElementProps<"span", SelectTypes.SelectValueState, SelectTypes.SelectValueProps>
export type SelectInputView = ElementProps<"input", SelectTypes.SelectInputState>
export type SelectContentView = ElementProps<"div", SelectTypes.SelectContentState, SelectTypes.SelectContentProps>
export type SelectItemTextView = ElementProps<"span", SelectTypes.SelectItemTextState>
export type SelectItemIndicatorView = ElementProps<"span", SelectTypes.SelectItemIndicatorState, SelectTypes.SelectItemIndicatorProps>
export type SelectItemIconView = ElementProps<"span", SelectTypes.SelectItemIconState, SelectTypes.SelectItemIconProps>
export type SelectSelectAllView = ElementProps<"div", SelectTypes.SelectSelectAllState>
export type SelectArrowView = ElementProps<"div", SelectTypes.SelectArrowState>
export type SelectClearView = ElementProps<"button", SelectTypes.SelectClearState, SelectTypes.SelectClearProps>
export type SelectEmptyView = ElementProps<"div", SelectTypes.SelectEmptyState>
export type SelectStatusView = ElementProps<"div", SelectTypes.SelectStatusState>
export type SelectItemView<T = string> = SelectTypes.SelectItemProps<T> & Omit<PartProps<"div", SelectTypes.SelectItemState>, "value" | "onChange" | "onSelect">
export type SelectProps<T = string, Multiple extends boolean | undefined = false> = SelectTypes.SelectOptions<T, Multiple> & { children?: JSX.Element }
export type SelectListView = PartProps<"div", SelectTypes.SelectContentState>
export type SelectIconView = Omit<PartProps<"span">, "children">
export type SearchLabelView = PartProps<"label">

import type * as ComboboxTypes from "@ui-sdk/core/combobox"
export type ComboboxTriggerView = ElementProps<"button", ComboboxTypes.ComboboxTriggerState>
export type ComboboxContentView = ElementProps<"div", ComboboxTypes.ComboboxContentState, ComboboxTypes.ComboboxContentProps>
export type ComboboxItemTextView = ElementProps<"span", ComboboxTypes.ComboboxItemTextState>
export type ComboboxItemIconView = ElementProps<"span", ComboboxTypes.ComboboxItemIconState, ComboboxTypes.ComboboxItemIconProps>
export type ComboboxArrowView = ElementProps<"div", ComboboxTypes.ComboboxArrowState>
export type ComboboxClearView = ElementProps<"button", ComboboxTypes.ComboboxClearState, ComboboxTypes.ComboboxClearProps>
export type ComboboxEmptyView = ElementProps<"div", ComboboxTypes.ComboboxEmptyState>
export type ComboboxStatusView = ElementProps<"div", ComboboxTypes.ComboboxStatusState>
export type ComboboxItemIndicatorView = ElementProps<"span", ComboboxTypes.ComboboxItemIndicatorState, ComboboxTypes.ComboboxItemIndicatorProps>
export type ComboboxSelectAllView = ElementProps<"div", ComboboxTypes.ComboboxSelectAllState>
export type ComboboxCreateView = ElementProps<"div", ComboboxTypes.ComboboxCreateState, ComboboxTypes.ComboboxCreateProps>
export type ComboboxItemView<T = string> = ComboboxTypes.ComboboxItemProps<T> & Omit<PartProps<"div", ComboboxTypes.ComboboxItemState>, "value" | "onChange" | "onSelect">
export type ComboboxListView = PartProps<"div", ComboboxTypes.ComboboxContentState>
export type ComboboxInputView = Omit<PartProps<"input", ComboboxTypes.ComboboxInputState>, "value" | "defaultValue" | "children" | "readonly">
export type ComboboxProps<T = string, Multiple extends boolean | undefined = false> = ComboboxTypes.ComboboxOptions<T, Multiple> & { children?: JSX.Element }
export type ComboboxValueView = ComboboxTypes.ComboboxValueProps & { children?: JSX.Element | ((state: ComboboxTypes.ComboboxValueState) => JSX.Element) }
export type ComboboxChipsOverflowView = PartProps<"span", ComboboxTypes.ComboboxChipsOverflowState>
export type ComboboxRemoveView = PartProps<"button", ComboboxTypes.ComboboxClearState>
export type ComboboxChipView<T = string> = ComboboxTypes.ComboboxChipProps<T> & Omit<PartProps<"div", ComboboxTypes.ComboboxChipState>, "value" | "onChange" | "onSelect">

import type * as AutocompleteTypes from "@ui-sdk/core/autocomplete"
export type AutocompleteTriggerView = ElementProps<"button", AutocompleteTypes.AutocompleteTriggerState>
export type AutocompleteContentView = ElementProps<"div", AutocompleteTypes.AutocompleteContentState, AutocompleteTypes.AutocompleteContentProps>
export type AutocompleteItemTextView = ElementProps<"span", AutocompleteTypes.AutocompleteItemTextState>
export type AutocompleteItemIconView = ElementProps<"span", AutocompleteTypes.AutocompleteItemIconState, AutocompleteTypes.AutocompleteItemIconProps>
export type AutocompleteArrowView = ElementProps<"div", AutocompleteTypes.AutocompleteArrowState>
export type AutocompleteClearView = ElementProps<"button", AutocompleteTypes.AutocompleteClearState, AutocompleteTypes.AutocompleteClearProps>
export type AutocompleteEmptyView = ElementProps<"div", AutocompleteTypes.AutocompleteEmptyState>
export type AutocompleteStatusView = ElementProps<"div", AutocompleteTypes.AutocompleteStatusState>
export type AutocompleteItemView = AutocompleteTypes.AutocompleteItemProps & Omit<PartProps<"div", AutocompleteTypes.AutocompleteItemState>, "value" | "onChange" | "onSelect">
export type AutocompleteListView = PartProps<"div", AutocompleteTypes.AutocompleteContentState>
export type AutocompleteInputView = Omit<PartProps<"input", AutocompleteTypes.AutocompleteInputState>, "value" | "defaultValue" | "children" | "readonly">
export type AutocompleteProps = AutocompleteTypes.AutocompleteOptions & { children?: JSX.Element }
