import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync('src/components/VisualLab/index.tsx', 'utf8');
const scripts = Array.from(
  source.matchAll(/<script>([\s\S]*?)<\/script>/g),
  (match) => match[1]
);

test('palette filtering and scroll handlers tolerate blocked storage on all three lab pages', () => {
  assert.equal(scripts.length, 4);
  for (const scrollScript of scripts.slice(1)) {
    for (const failure of ['access', 'read', 'write']) {
      const dom = new JSDOM(
        '<button data-palette-filter="solid"></button><section data-palette-family="metalic"></section>'
      );
      const { document } = dom.window;
      const parent = {
        get sessionStorage() {
          if (failure === 'access') throw Error('blocked');
          return {
            getItem: () => {
              if (failure === 'read') throw Error('blocked');
              return null;
            },
            setItem: () => {
              throw Error('quota');
            },
          };
        },
      };
      const context = createContext({
        parent,
        document,
        window: dom.window,
        setTimeout: () => 0,
      });
      try {
        runInContext(scripts[0], context);
        runInContext(scrollScript, context);
        const button = document.querySelector('button')!;
        button.click();
        assert.equal(button.getAttribute('aria-pressed'), 'true');
        assert.equal(document.querySelector('section')!.hidden, true);
        dom.window.dispatchEvent(new dom.window.Event('scroll'));
      } finally {
        dom.window.close();
      }
    }
  }
});
