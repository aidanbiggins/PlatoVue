/**
 * Select — the one single-value picker.
 *
 * Re-exported from `../SelectV2`, which is the app's rich select: a combobox
 * trigger at 44px, a glass popover, full keyboard operation (Arrow / Home /
 * End / Enter / Escape), a filter box above 8 options, and a second line of
 * context per option. `SelectV2` stays exported under its own name for the
 * scenario forms that already import it.
 *
 * For several values at once, use `SelectPopover`.
 */

export { SelectV2 as Select, SelectV2, default } from '../SelectV2';
export type {
  SelectV2Option,
  SelectV2Option as SelectOption,
  SelectV2Props,
  SelectV2Props as SelectProps,
} from '../SelectV2';
