"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const postcss = require("postcss");
const { transformToRtl, stripRtlComments } = require("./rtl-transform");

function findDecls(root, selectorSubstring, prop) {
  const results = [];
  root.walkRules((rule) => {
    const selectors = rule.selectors || [rule.selector];
    if (selectors.some((s) => s.trim() === selectorSubstring || s.includes(selectorSubstring))) {
      rule.walkDecls(prop, (decl) => {
        results.push({ selector: rule.selector, prop: decl.prop, value: decl.value, important: !!decl.important });
      });
    }
  });
  return results;
}

function getExactRuleMap(cssText) {
  const root = postcss.parse(cssText);
  const map = new Map();
  root.walkRules((rule) => {
    if (rule.parent && rule.parent.type === "atrule") {
      return;
    }
    const key = rule.selector.replace(/\s+/g, " ").trim();
    if (!map.has(key)) {
      map.set(key, new Map());
    }
    const declMap = map.get(key);
    rule.walkDecls((decl) => {
      declMap.set(decl.prop, decl.value + (decl.important ? "!important" : ""));
    });
  });
  return map;
}

// 1. Unit tests for transformToRtl
{
  const unitInput = `
    .a { margin: 1px 2px 3px 4px; padding: calc(1rem + 2px) 10px 5px 20px; }
    .b { border-radius: 1px 2px; }
    .c { border-radius: 1px 2px 3px; }
    .d { border-radius: 1px 2px 3px 4px / 5px 6px 7px 8px; }
    .e { background-position: right .75rem center; }
    .f { background-position: 100% 50%, 0% 0%; }
    .g { transform: translateX(-100%) rotateY(-30deg) rotate(45deg); }
    .h { transform: translateX(calc(100% - 10px)); }
    .i { box-shadow: -5px 0 10px 0 rgba(0, 0, 0, 0.1), inset 2px 0 0 #000; }
    .j { /*! rtl:ignore */ border-width: 0 2px 2px 0; right: 1.7rem; }
    .k { background-image: linear-gradient(to right, #fff, #000); }
    .l { background: url("left-right.png") no-repeat right .75rem center; }
    .m { direction: ltr; /*! rtl:ignore */ direction: ltr; }
    .n { /*! rtl:begin:ignore */ left: 10px; /*! rtl:end:ignore */ left: 20px; }
  `;

  const rtl = transformToRtl(unitInput);
  assert(!/rtl:(?:ignore|begin:ignore|end:ignore)/i.test(rtl), "RTL directives must be stripped from RTL output");
  const root = postcss.parse(rtl);

  assert.strictEqual(findDecls(root, ".a", "margin")[0].value, "1px 4px 3px 2px");
  assert.strictEqual(findDecls(root, ".a", "padding")[0].value, "calc(1rem + 2px) 20px 5px 10px");
  assert.strictEqual(findDecls(root, ".b", "border-radius")[0].value, "2px 1px");
  assert.strictEqual(findDecls(root, ".c", "border-radius")[0].value, "2px 1px 2px 3px");
  assert.strictEqual(findDecls(root, ".d", "border-radius")[0].value, "2px 1px 4px 3px / 6px 5px 8px 7px");
  assert.strictEqual(findDecls(root, ".e", "background-position")[0].value, "left .75rem center");
  assert.strictEqual(findDecls(root, ".f", "background-position")[0].value, "0% 50%, 100% 0%");
  assert.strictEqual(findDecls(root, ".g", "transform")[0].value, "translateX(100%) rotateY(30deg) rotate(45deg)");
  assert.strictEqual(findDecls(root, ".h", "transform")[0].value, "translateX(calc(-1 * (calc(100% - 10px))))");
  assert.strictEqual(findDecls(root, ".i", "box-shadow")[0].value, "5px 0 10px 0 rgba(0, 0, 0, 0.1), inset -2px 0 0 #000");
  assert.strictEqual(findDecls(root, ".j", "border-width")[0].value, "0 2px 2px 0");
  assert.strictEqual(findDecls(root, ".j", "left")[0].value, "1.7rem");
  assert.strictEqual(findDecls(root, ".k", "background-image")[0].value, "linear-gradient(to left, #fff, #000)");
  assert.strictEqual(findDecls(root, ".l", "background")[0].value, 'url("left-right.png") no-repeat left .75rem center');
  const mDirs = findDecls(root, ".m", "direction").map((d) => d.value);
  assert.deepStrictEqual(mDirs, ["rtl", "ltr"]);
  assert.strictEqual(findDecls(root, ".n", "left")[0].value, "10px");
  assert.strictEqual(findDecls(root, ".n", "right")[0].value, "20px");

  const stripped = stripRtlComments(unitInput);
  assert(!/rtl:(?:ignore|begin:ignore|end:ignore)/i.test(stripped), "RTL directives must be stripped from LTR output");
  console.log("PASS: unit tests for transformToRtl & stripRtlComments");
}

// 2. Ground-truth parity check against Bootstrap 5.3.9 official bootstrap.rtl.css
{
  const bsLtr = fs.readFileSync(path.join(__dirname, "../node_modules/bootstrap/dist/css/bootstrap.css"), "utf8");
  const bsRtl = fs.readFileSync(path.join(__dirname, "../node_modules/bootstrap/dist/css/bootstrap.rtl.css"), "utf8");

  const ourMap = getExactRuleMap(transformToRtl(bsLtr));
  const officialMap = getExactRuleMap(bsRtl);

  const checks = [
    [".ms-auto", "margin-right", "auto!important"],
    [".me-1", "margin-left", "0.25rem!important"],
    [".ms-1", "margin-right", "0.25rem!important"],
    [".ps-3", "padding-right", "1rem!important"],
    [".pe-3", "padding-left", "1rem!important"],
    [".text-start", "text-align", "right!important"],
    [".text-end", "text-align", "left!important"],
    [".form-select", "background-position", "left 0.75rem center"],
    [".form-select", "padding", "0.375rem 0.75rem 0.375rem 2.25rem"],
    [".form-check", "padding-right", "1.5em"],
    [".form-check .form-check-input", "float", "right"],
    [".form-check .form-check-input", "margin-right", "-1.5em"],
    [".form-switch", "padding-right", "2.5em"],
    [".form-switch .form-check-input", "margin-right", "-2.5em"],
    [".dropdown-menu-end", "--bs-position", "end"],
    [".accordion-button::after", "margin-right", "auto"],
    [".offcanvas.offcanvas-start", "right", "0"],
    [".modal-header .btn-close", "margin-left", "calc(-0.5 * var(--bs-modal-header-padding-x))"],
    [".modal-header .btn-close", "margin-right", "auto"],
    [".input-group > :not(:first-child):not(.dropdown-menu):not(.valid-tooltip):not(.valid-feedback):not(.invalid-tooltip):not(.invalid-feedback)", "margin-right", "calc(-1 * var(--bs-border-width))"]
  ];

  const mismatches = [];
  for (const [sel, prop, expected] of checks) {
    const officialVal = officialMap.get(sel)?.get(prop);
    const ourVal = ourMap.get(sel)?.get(prop);
    if (ourVal !== expected || (officialVal && ourVal !== officialVal)) {
      mismatches.push({ sel, prop, expected, officialVal, ourVal });
    }
  }
  if (mismatches.length > 0) {
    console.error("Bootstrap RTL parity mismatches:", JSON.stringify(mismatches, null, 2));
    process.exit(1);
  }
  console.log(`PASS: Bootstrap 5.3.9 RTL parity check (${checks.length} key utilities matched official bootstrap.rtl.css)`);
}

// 3. Verify built dist/css/app.css and dist/css/app.rtl.css
{
  const ltrPath = path.join(__dirname, "../dist/css/app.css");
  const rtlPath = path.join(__dirname, "../dist/css/app.rtl.css");

  assert(fs.existsSync(ltrPath), "dist/css/app.css must exist");
  assert(fs.existsSync(rtlPath), "dist/css/app.rtl.css must exist");

  const ltrCss = fs.readFileSync(ltrPath, "utf8");
  const rtlCss = fs.readFileSync(rtlPath, "utf8");

  assert(ltrCss.length > 100000, "dist/css/app.css unexpectedly small");
  assert(rtlCss.length > 100000, "dist/css/app.rtl.css unexpectedly small");
  assert(!/rtl:(?:ignore|begin:ignore|end:ignore)/i.test(ltrCss), "LTR app.css still contains rtl directive comments");
  assert(!/rtl:(?:ignore|begin:ignore|end:ignore)/i.test(rtlCss), "RTL app.rtl.css still contains rtl directive comments");

  const ltrRoot = postcss.parse(ltrCss);
  const rtlRoot = postcss.parse(rtlCss);

  // Bare .content / .navbar-nav / .sidebar / footer.footer / .settings must NOT force direction:ltr in either bundle
  for (const sel of [".content", ".navbar-nav", ".navbar input", ".sidebar", "footer.footer", ".settings"]) {
    const bareLtr = findDecls(ltrRoot, sel, "direction").filter((d) => d.selector.split(",").map((s) => s.trim()).includes(sel));
    assert.strictEqual(bareLtr.length, 0, `Bare ${sel} must not have direction in app.css; found: ${JSON.stringify(bareLtr)}`);
  }

  // Scoped right-sidebar fallback on LTR documents must remain intact in both bundles
  assert(/html\[data-sidebar-position=right\]:not\(\[dir=["']?rtl["']?\]\)/.test(ltrCss), "Missing scoped right-sidebar rule in app.css");
  assert(/html\[data-sidebar-position=right\]:not\(\[dir=["']?rtl["']?\]\)/.test(rtlCss), "Missing scoped right-sidebar rule in app.rtl.css");

  // Key RTL flips in dist/css/app.rtl.css
  assert(findDecls(rtlRoot, ".ms-auto", "margin-right").some((d) => d.value === "auto" && d.important), ".ms-auto must map to margin-right:auto!important");
  assert(findDecls(rtlRoot, ".text-start", "text-align").some((d) => d.value === "right" && d.important), ".text-start must map to text-align:right!important");
  assert(findDecls(rtlRoot, "body:not([data-sidebar-position=right]) .navbar-align", "margin-right").some((d) => d.value === "auto"), ".navbar-align must flip to margin-right:auto");
  assert(findDecls(rtlRoot, "body:not([data-sidebar-position=right]) .sidebar.collapsed", "margin-right").some((d) => d.value.startsWith("-")), ".sidebar.collapsed must flip to negative margin-right");
  assert(findDecls(rtlRoot, ".dropdown-toggle:after", "border-width").some((d) => d.value === "0 2px 2px 0"), ".dropdown-toggle:after border-width must stay unflipped");
  assert(findDecls(rtlRoot, ".sidebar [data-bs-toggle=collapse]:before", "border-width").some((d) => d.value.replace(/\s+/g, " ").startsWith("0 ") && d.value.endsWith(" 0")) ||
         findDecls(rtlRoot, ".sidebar [data-bs-toggle=\"collapse\"]:before", "border-width").some((d) => d.value.replace(/\s+/g, " ").startsWith("0 ") && d.value.endsWith(" 0")),
         "sidebar collapse chevron border-width must stay unflipped");
  assert(findDecls(rtlRoot, ".form-select", "background-position").some((d) => d.value.includes("left")), ".form-select chevron must move to left in RTL");
  assert(/html\[dir=["']?rtl["']?\] \.text-uppercase\{letter-spacing:0\}/.test(rtlCss), "Missing RTL text-uppercase letter-spacing:0 rule");

  console.log(`PASS: dist/css/app.css (${ltrCss.length} bytes) and dist/css/app.rtl.css (${rtlCss.length} bytes) verified`);
}
