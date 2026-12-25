"use strict";

const postcss = require("postcss");

const PROP_SWAPS = {
  left: "right",
  right: "left",
  "margin-left": "margin-right",
  "margin-right": "margin-left",
  "padding-left": "padding-right",
  "padding-right": "padding-left",
  "border-left": "border-right",
  "border-right": "border-left",
  "border-left-width": "border-right-width",
  "border-right-width": "border-left-width",
  "border-left-style": "border-right-style",
  "border-right-style": "border-left-style",
  "border-left-color": "border-right-color",
  "border-right-color": "border-left-color",
  "border-top-left-radius": "border-top-right-radius",
  "border-top-right-radius": "border-top-left-radius",
  "border-bottom-left-radius": "border-bottom-right-radius",
  "border-bottom-right-radius": "border-bottom-left-radius",
  "scroll-margin-left": "scroll-margin-right",
  "scroll-margin-right": "scroll-margin-left",
  "scroll-padding-left": "scroll-padding-right",
  "scroll-padding-right": "scroll-padding-left",
  "inset-inline-start": "inset-inline-start",
  "inset-inline-end": "inset-inline-end"
};

const QUAD_PROPS = new Set([
  "margin",
  "padding",
  "border-width",
  "border-style",
  "border-color",
  "scroll-margin",
  "scroll-padding"
]);

const LEFT_RIGHT_KEYWORD_PROPS = new Set([
  "text-align",
  "float",
  "clear"
]);

const ORIGIN_PROPS = new Set([
  "transform-origin",
  "perspective-origin"
]);

const BG_POS_PROPS = new Set([
  "background-position",
  "background-position-x"
]);

/**
 * Split a CSS value by top-level whitespace (outside quotes and parentheses).
 */
function splitByWhitespace(value) {
  const tokens = [];
  let current = "";
  let depth = 0;
  let quote = null;

  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < value.length) {
        current += value[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === "(") {
      depth++;
      current += ch;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (depth === 0 && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Split a CSS value by a top-level delimiter character (outside quotes and parentheses).
 */
function splitByTopLevel(value, delimiter) {
  const parts = [];
  let current = "";
  let depth = 0;
  let quote = null;

  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && i + 1 < value.length) {
        current += value[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === "(") {
      depth++;
      current += ch;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (depth === 0 && ch === delimiter) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

function swapLeftRightWord(token) {
  const lower = token.toLowerCase();
  if (lower === "left") return "right";
  if (lower === "right") return "left";
  return token;
}

function flipPercent(token) {
  const m = token.match(/^(-?\d+(?:\.\d+)?)%$/);
  if (!m) return token;
  const num = parseFloat(m[1]);
  if (Number.isNaN(num)) return token;
  const flipped = Number((100 - num).toFixed(4));
  return `${flipped}%`;
}

function flipQuad(value) {
  const tokens = splitByWhitespace(value.trim());
  if (tokens.length === 4) {
    return `${tokens[0]} ${tokens[3]} ${tokens[2]} ${tokens[1]}`;
  }
  return value;
}

function flipBorderRadiusPart(part) {
  const tokens = splitByWhitespace(part.trim());
  if (tokens.length === 2) {
    return `${tokens[1]} ${tokens[0]}`;
  }
  if (tokens.length === 3) {
    return `${tokens[1]} ${tokens[0]} ${tokens[1]} ${tokens[2]}`;
  }
  if (tokens.length === 4) {
    return `${tokens[1]} ${tokens[0]} ${tokens[3]} ${tokens[2]}`;
  }
  return part.trim();
}

function flipBorderRadius(value) {
  const halves = splitByTopLevel(value, "/");
  return halves.map(flipBorderRadiusPart).join(" / ");
}

function isZeroValue(raw) {
  const s = raw.trim();
  return /^[+-]?0+(?:\.0+)?(?:[a-z%]+)?$/i.test(s);
}

function negateCssTerm(raw) {
  const s = raw.trim();
  if (!s || isZeroValue(s)) {
    return s;
  }
  if (s.startsWith("-")) {
    return s.slice(1);
  }
  if (s.startsWith("+")) {
    return `-${s.slice(1)}`;
  }
  if (/^(?:calc|var|min|max|clamp)\(/i.test(s)) {
    // Handle calc(-1 * (...)) cleanly to avoid double wrapping
    const unwrap = s.match(/^calc\(\s*-1\s*\*\s*\(([\s\S]*)\)\s*\)$/i);
    if (unwrap) {
      return `calc(${unwrap[1]})`;
    }
    return `calc(-1 * (${s}))`;
  }
  if (/^(?:\d|\.\d)/.test(s)) {
    return `-${s}`;
  }
  return s;
}

function flipGradientDirections(value) {
  return value.replace(/(repeating-)?linear-gradient\(([^)]+)\)/gi, (full, rep, inner) => {
    const args = splitByTopLevel(inner, ",");
    if (args.length === 0) return full;
    const first = args[0];
    const replaced = first.replace(/\bto\s+(top|bottom)?\s*(left|right)(?:\s+(top|bottom))?\b/gi, (m) => {
      return m.replace(/\b(left|right)\b/gi, (dir) => (dir.toLowerCase() === "left" ? "right" : "left"));
    });
    if (replaced === first) return full;
    args[0] = replaced;
    return `${rep || ""}linear-gradient(${args.join(",")})`;
  });
}

/**
 * Safely transform non-url(...) segments of a CSS function-bearing value.
 */
function mapOutsideUrls(value, fn) {
  let out = "";
  let i = 0;
  while (i < value.length) {
    const urlIdx = value.toLowerCase().indexOf("url(", i);
    if (urlIdx === -1) {
      out += fn(value.slice(i));
      break;
    }
    if (urlIdx > i) {
      out += fn(value.slice(i, urlIdx));
    }
    // Find matching closing paren for url(...)
    let j = urlIdx + 4;
    let quote = null;
    while (j < value.length) {
      const ch = value[j];
      if (quote) {
        if (ch === "\\" && j + 1 < value.length) {
          j += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ")") {
        j++;
        break;
      }
      j++;
    }
    out += value.slice(urlIdx, j);
    i = j;
  }
  return out;
}

function flipOriginValue(value) {
  const tokens = splitByWhitespace(value.trim());
  if (tokens.length === 0) return value;
  let swappedKeyword = false;
  const result = tokens.map((tok) => {
    const swapped = swapLeftRightWord(tok);
    if (swapped !== tok) {
      swappedKeyword = true;
      return swapped;
    }
    return tok;
  });
  if (!swappedKeyword && /%$/.test(result[0])) {
    result[0] = flipPercent(result[0]);
  }
  return result.join(" ");
}

function flipBackgroundPositionLayer(layer, isXOnly) {
  const leading = layer.match(/^\s*/)[0];
  const trailing = layer.match(/\s*$/)[0];
  const trimmed = layer.trim();
  if (!trimmed) return layer;
  const tokens = splitByWhitespace(trimmed);
  let hasKeyword = false;
  const out = tokens.map((tok) => {
    const swapped = swapLeftRightWord(tok);
    if (swapped !== tok) {
      hasKeyword = true;
      return swapped;
    }
    return tok;
  });
  if (!hasKeyword) {
    // Only flip the horizontal token: first token if it is a percentage (unless preceded by top/bottom)
    const firstLower = out[0].toLowerCase();
    if (firstLower === "top" || firstLower === "bottom") {
      if (!isXOnly && out.length >= 2 && /%$/.test(out[1])) {
        out[1] = flipPercent(out[1]);
      }
    } else if (/%$/.test(out[0])) {
      out[0] = flipPercent(out[0]);
    }
  }
  return `${leading}${out.join(" ")}${trailing}`;
}

function flipBackgroundPosition(value, isXOnly) {
  return splitByTopLevel(value, ",")
    .map((layer) => flipBackgroundPositionLayer(layer, isXOnly))
    .join(",");
}

function flipBackgroundShorthand(value) {
  return splitByTopLevel(value, ",")
    .map((layer) =>
      mapOutsideUrls(layer, (seg) => {
        let updated = flipGradientDirections(seg);
        // Flip horizontal position keywords outside function calls (e.g. "no-repeat right 0.75rem center")
        // Avoid altering tokens inside parentheses like var(--bs-...)
        let out = "";
        let depth = 0;
        let word = "";
        const flushWord = () => {
          if (!word) return;
          out += depth === 0 ? swapLeftRightWord(word) : word;
          word = "";
        };
        for (let i = 0; i < updated.length; i++) {
          const ch = updated[i];
          if (ch === "(") {
            flushWord();
            depth++;
            out += ch;
          } else if (ch === ")") {
            flushWord();
            depth = Math.max(0, depth - 1);
            out += ch;
          } else if (/[A-Za-z0-9_-]/.test(ch)) {
            word += ch;
          } else {
            flushWord();
            out += ch;
          }
        }
        flushWord();
        return out;
      })
    )
    .join(",");
}

function flipBackgroundImage(value) {
  return splitByTopLevel(value, ",")
    .map((layer) => mapOutsideUrls(layer, flipGradientDirections))
    .join(",");
}

function flipTransform(value) {
  // Walk function calls properly with nested parens support (e.g. translateX(calc(...)))
  let out = "";
  let i = 0;
  while (i < value.length) {
    const m = value.slice(i).match(/^([A-Za-z0-9_-]+)\(/);
    if (!m) {
      out += value[i];
      i++;
      continue;
    }
    const name = m[1];
    const startArgs = i + m[0].length;
    let depth = 1;
    let j = startArgs;
    while (j < value.length && depth > 0) {
      if (value[j] === "(") depth++;
      else if (value[j] === ")") depth--;
      j++;
    }
    const inner = value.slice(startArgs, j - 1);
    const lower = name.toLowerCase();
    if (lower === "translatex" || lower === "rotatey" || lower === "skewx") {
      out += `${name}(${negateCssTerm(inner)})`;
    } else if (lower === "translate" || lower === "translate3d") {
      const args = splitByTopLevel(inner, ",");
      if (args.length >= 1) {
        const lead = args[0].match(/^\s*/)[0];
        const trail = args[0].match(/\s*$/)[0];
        args[0] = `${lead}${negateCssTerm(args[0])}${trail}`;
      }
      out += `${name}(${args.join(",")})`;
    } else {
      out += `${name}(${inner})`;
    }
    i = j;
  }
  return out;
}

function isLengthToken(tok) {
  return /^[+-]?(?:\d|\.\d)/.test(tok) || /^(?:calc|var|min|max|clamp)\(/i.test(tok);
}

function flipBoxShadow(value) {
  if (/^(?:none|inherit|initial|unset|revert)$/i.test(value.trim())) {
    return value;
  }
  return splitByTopLevel(value, ",")
    .map((layer) => {
      const leading = layer.match(/^\s*/)[0];
      const trailing = layer.match(/\s*$/)[0];
      const tokens = splitByWhitespace(layer.trim());
      for (let idx = 0; idx < tokens.length; idx++) {
        if (tokens[idx].toLowerCase() === "inset") {
          continue;
        }
        if (isLengthToken(tokens[idx])) {
          tokens[idx] = negateCssTerm(tokens[idx]);
          break;
        }
        // First non-inset token wasn't a length (e.g. var(--bs-box-shadow))
        break;
      }
      return `${leading}${tokens.join(" ")}${trailing}`;
    })
    .join(",");
}

function isRtlDirective(commentNode) {
  return /^!\s*rtl:(ignore|begin:ignore|end:ignore)\s*$/i.test(commentNode.text);
}

function getRtlDirective(commentNode) {
  const m = commentNode.text.match(/^!\s*rtl:(ignore|begin:ignore|end:ignore)\s*$/i);
  return m ? m[1].toLowerCase() : null;
}

function transformDeclaration(decl) {
  const prop = decl.prop.toLowerCase();

  // Do not flip CSS custom properties — Bootstrap/UIStack variables like --bs-body-text-align
  // are already consumed via flipped rules or handled explicitly below.
  if (prop.startsWith("--")) {
    return;
  }

  if (Object.prototype.hasOwnProperty.call(PROP_SWAPS, prop)) {
    decl.prop = PROP_SWAPS[prop];
    return;
  }

  if (QUAD_PROPS.has(prop)) {
    decl.value = flipQuad(decl.value);
    return;
  }

  if (prop === "border-radius") {
    decl.value = flipBorderRadius(decl.value);
    return;
  }

  if (LEFT_RIGHT_KEYWORD_PROPS.has(prop)) {
    decl.value = swapLeftRightWord(decl.value.trim());
    return;
  }

  if (prop === "direction") {
    const v = decl.value.trim().toLowerCase();
    if (v === "ltr") decl.value = "rtl";
    else if (v === "rtl") decl.value = "ltr";
    return;
  }

  if (ORIGIN_PROPS.has(prop)) {
    decl.value = flipOriginValue(decl.value);
    return;
  }

  if (BG_POS_PROPS.has(prop)) {
    decl.value = flipBackgroundPosition(decl.value, prop === "background-position-x");
    return;
  }

  if (prop === "background") {
    decl.value = flipBackgroundShorthand(decl.value);
    return;
  }

  if (prop === "background-image") {
    decl.value = flipBackgroundImage(decl.value);
    return;
  }

  if (prop === "transform") {
    decl.value = flipTransform(decl.value);
    return;
  }

  if (prop === "box-shadow") {
    decl.value = flipBoxShadow(decl.value);
  }
}

function processContainer(container, parentIgnored) {
  let blockIgnored = parentIgnored;
  let ignoreNext = false;
  const toRemove = [];

  for (const node of container.nodes || []) {
    if (node.type === "comment") {
      const directive = getRtlDirective(node);
      if (directive === "ignore") {
        ignoreNext = true;
        toRemove.push(node);
      } else if (directive === "begin:ignore") {
        blockIgnored = true;
        toRemove.push(node);
      } else if (directive === "end:ignore") {
        blockIgnored = false;
        toRemove.push(node);
      }
      continue;
    }

    const skip = blockIgnored || ignoreNext;
    ignoreNext = false;

    if (node.type === "decl") {
      if (!skip) {
        transformDeclaration(node);
      }
    } else if (node.type === "rule" || node.type === "atrule") {
      if (!skip && node.nodes) {
        processContainer(node, false);
      }
    }
  }

  for (const rem of toRemove) {
    rem.remove();
  }
}

function stripCommentsFromContainer(container) {
  const toRemove = [];
  for (const node of container.nodes || []) {
    if (node.type === "comment" && isRtlDirective(node)) {
      toRemove.push(node);
    } else if (node.nodes) {
      stripCommentsFromContainer(node);
    }
  }
  for (const rem of toRemove) {
    rem.remove();
  }
}

function transformToRtl(css) {
  const root = postcss.parse(css);
  processContainer(root, false);
  return root.toString();
}

function stripRtlComments(css) {
  const root = postcss.parse(css);
  stripCommentsFromContainer(root);
  return root.toString();
}

module.exports = {
  transformToRtl,
  stripRtlComments
};
