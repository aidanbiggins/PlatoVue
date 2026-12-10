/**
 * Toggle — the on/off switch. Re-exports `ToggleSwitch` from the shared
 * `ui/toggles` layer (retuned there: `focus-visible` ring, `bg-primary` when
 * on, token thumb) so the two existing call sites keep working unchanged.
 *
 * Use a toggle when the change takes effect immediately. If the user has to
 * press Save afterwards, use a `Checkbox`.
 */

export { ToggleSwitch as Toggle, ToggleSwitch } from '../../../../components/ui/toggles';
