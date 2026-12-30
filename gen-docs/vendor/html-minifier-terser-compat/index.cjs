'use strict';

let minifierPromise;

function minify(html, options) {
  minifierPromise ??= import('html-minifier').then((module) => module.minify);
  return minifierPromise.then((minifier) => {
    const adaptedOptions = { ...options };

    if ('sortClassName' in adaptedOptions) {
      adaptedOptions.sortClassNames = adaptedOptions.sortClassName;
      delete adaptedOptions.sortClassName;
    }

    if (
      adaptedOptions.removeScriptTypeAttributes ||
      adaptedOptions.removeStyleLinkTypeAttributes
    ) {
      adaptedOptions.removeDefaultTypeAttributes = true;
    }
    delete adaptedOptions.removeScriptTypeAttributes;
    delete adaptedOptions.removeStyleLinkTypeAttributes;

    return minifier(html, adaptedOptions);
  });
}

module.exports = { minify };
