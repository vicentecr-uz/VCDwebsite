import { expect, test } from 'bun:test';
import { Window } from 'happy-dom';

test('cancelling a running animation rejects finished without an unhandled rejection, as in browsers', async () => {
  const window = new Window();
  const element = window.document.createElement('div');
  window.document.body.append(element);
  try {
    const animation = element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1000 });
    animation.cancel();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(animation.playState).toBe('idle');
    await expect(animation.finished).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    await window.happyDOM.close();
  }
});
