import { getSectionRoots } from './devSectionPaths';

export function syncEmptyZoneState(spacingStates: ReadonlyArray<{ element: HTMLElement; control: HTMLElement }>) {
  document.querySelectorAll<HTMLElement>('[data-dev-project-drop-zone]').forEach((zone) => {
    const empty = getSectionRoots(zone).length === 0;
    zone.classList.toggle('is-dev-empty-page', empty);
    spacingStates.filter((state) => state.element.parentElement === zone).forEach((state) => {
      const sentinel = state.element.dataset.devSpacingWritePath === '["trailingSpacing"]';
      state.control.classList.toggle('is-dev-empty-add', empty && sentinel);
    });
  });
}
