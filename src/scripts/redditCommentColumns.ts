export function populateCommentColumns(track: HTMLElement) {
  const columns = track.querySelectorAll<HTMLElement>('[data-reddit-board-col]');
  const source = columns[0]?.querySelector<HTMLElement>('[data-reddit-board-copy="1"]');
  if (!source || track.querySelector('[data-reddit-board-copy="0"]')) return;

  const template = source.cloneNode(true) as HTMLElement;
  template.setAttribute('aria-hidden', 'true');
  template.querySelectorAll('a').forEach(link => { link.tabIndex = -1; });
  template.querySelectorAll('[data-dev-text-document]').forEach(node => {
    node.removeAttribute('data-dev-text-document');
    node.removeAttribute('data-dev-text-path');
    node.removeAttribute('data-dev-text-kind');
  });

  columns.forEach((column, index) => {
    const rotated = template.cloneNode(true) as HTMLElement;
    const offset = Math.floor(rotated.childElementCount * index / columns.length);
    rotated.append(...Array.from(rotated.children).slice(0, offset));
    if (index !== 0) column.append(rotated.cloneNode(true));

    rotated.dataset.redditBoardCopy = '0';
    rotated.inert = true;
    rotated.querySelectorAll('[data-reddit-comment-hit]').forEach(link => link.remove());
    const after = rotated.cloneNode(true) as HTMLElement;
    after.dataset.redditBoardCopy = '2';
    column.prepend(rotated);
    column.append(after);
  });
}
