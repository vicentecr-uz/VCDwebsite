import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { pinEditedBlock } from '../../src/lib/editedBlockPin';

function fixture() {
  const win = new Window({ url: 'http://localhost/', width: 1440, height: 900 });
  const doc = win.document;
  doc.body.innerHTML = '<main><section data-above></section><div data-block></div></main>';
  const block = doc.querySelector('[data-block]') as unknown as HTMLElement;
  const page = { y: 1000, above: 600 };
  block.getBoundingClientRect = () => ({ top: page.above + 400 - page.y } as DOMRect);
  win.scrollBy = ((options: ScrollToOptions) => {
    page.y += options.top ?? 0;
    win.dispatchEvent(new win.Event('scroll'));
  }) as typeof win.scrollBy;
  const resize = (width: number) => {
    win.happyDOM.setInnerWidth(width);
    win.dispatchEvent(new win.Event('resize'));
  };
  return { win, block, page, resize, top: () => block.getBoundingClientRect().top };
}

test('the edited block keeps its place in the view when the window resizes and content above reflows', () => {
  const f = fixture();
  const release = pinEditedBlock(f.block);
  assert.equal(f.block.hasAttribute('data-dev-editing'), true);
  assert.equal(f.top(), 0);
  f.page.above = 900;
  f.resize(700);
  assert.equal(f.top(), 0);
  release();
  assert.equal(f.block.hasAttribute('data-dev-editing'), false);
});

test('a scroll before the resize moves the place the block is held at', () => {
  const f = fixture();
  const release = pinEditedBlock(f.block);
  f.page.y = 800;
  f.win.dispatchEvent(new f.win.Event('scroll'));
  f.page.above = 350;
  f.resize(700);
  assert.equal(f.top(), 200);
  release();
});

test('a resize event without a size change, a canvas animation frame, or a released pin leaves the scroll alone', () => {
  const f = fixture();
  let release = pinEditedBlock(f.block);
  f.page.above = 900;
  f.win.dispatchEvent(new f.win.Event('resize'));
  assert.equal(f.page.y, 1000);
  f.win.document.documentElement.setAttribute('data-viewport-flux', '');
  f.resize(700);
  assert.equal(f.page.y, 1000);
  f.win.document.documentElement.removeAttribute('data-viewport-flux');
  release();
  release = pinEditedBlock(f.block);
  release();
  f.resize(500);
  assert.equal(f.page.y, 1000);
});
