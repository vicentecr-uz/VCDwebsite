export function replaceConvertedBlock(previousRoot: HTMLElement, nextRoot: HTMLElement, documentKey: string) {
  if (previousRoot.dataset.devContentId) nextRoot.dataset.devContentId = previousRoot.dataset.devContentId;
  if (previousRoot.dataset.siteAnnotationSectionId) {
    nextRoot.dataset.siteAnnotationSectionId = previousRoot.dataset.siteAnnotationSectionId;
    nextRoot.dataset.siteAnnotationDocument = documentKey;
    const layer = previousRoot.querySelector(':scope > [data-site-annotations]');
    if (layer) nextRoot.append(layer);
  }
  previousRoot.replaceWith(nextRoot);
}
