import { afterEach, describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { cleanup, render } from "@testing-library/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { MarkdownResponse } from "@/app/MarkdownResponse";

// Task 64. A response containing a Lagrangian used to show its LaTeX
// source on screen -- "$$\frac{1}{2} m \ell^2 \dot{\theta}^2$$" as
// literal characters.
//
// KaTeX output is identified by its own `.katex` wrapper class, which
// is a stable part of its public output contract. Asserting on that,
// rather than on rendered glyphs, keeps these tests about "was this
// typeset" rather than about KaTeX's internal markup.

afterEach(cleanup);

function typeset(container: HTMLElement) {
  return container.querySelectorAll(".katex").length;
}

// KaTeX emits the original TeX twice: once as typeset HTML, and once as a
// MathML <annotation> for screen readers and copy-paste. The annotation is
// visually hidden, so asserting "the source is gone" has to ignore it --
// otherwise every passing render still looks like it leaked raw LaTeX.
function visibleText(container: HTMLElement) {
  const clone = container.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".katex-mathml").forEach((n) => n.remove());
  return clone.textContent ?? "";
}

const LAGRANGIAN =
  "\\frac{1}{2} m \\ell^2 \\dot{\\theta}^2 + m g \\ell \\cos\\theta";

describe("math rendering", () => {
  test("Nik's pendulum block renders as typeset math, not raw LaTeX", () => {
    const { container } = render(
      <MarkdownResponse
        content={`The Lagrangian is:\n\n$$${LAGRANGIAN}$$\n`}
      />,
    );
    expect(typeset(container)).toBeGreaterThan(0);
    // The source must not survive as visible text.
    expect(visibleText(container)).not.toContain("\\frac");
    expect(visibleText(container)).not.toContain("\\dot");
    expect(visibleText(container)).not.toContain("$$");
  });

  test("inline math inside a sentence renders", () => {
    const { container } = render(
      <MarkdownResponse content={"Then \\(E = mc^2\\) follows directly."} />,
    );
    expect(typeset(container)).toBe(1);
    expect(container.textContent).toContain("follows directly");
    expect(visibleText(container)).not.toContain("\\(");
  });

  test("display math via \\[...\\] renders too", () => {
    const { container } = render(
      <MarkdownResponse content={"\\[ x^2 + y^2 = z^2 \\]"} />,
    );
    expect(typeset(container)).toBeGreaterThan(0);
  });

  // The brief's item 4: nested inside other markdown structures.
  test("math renders inside a list item", () => {
    const { container } = render(
      <MarkdownResponse
        content={"- kinetic term \\(T = \\tfrac{1}{2}mv^2\\)\n- second item\n"}
      />,
    );
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.querySelectorAll("li .katex").length).toBeGreaterThan(0);
  });

  test("math renders inside a table cell", () => {
    const { container } = render(
      <MarkdownResponse
        content={
          "| symbol | meaning |\n| --- | --- |\n| \\(\\theta\\) | angle |\n"
        }
      />,
    );
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(container.querySelectorAll("td .katex").length).toBeGreaterThan(0);
  });

  test("math renders inside a blockquote", () => {
    const { container } = render(
      <MarkdownResponse content={"> recall \\(a^2 + b^2 = c^2\\)\n"} />,
    );
    expect(
      container.querySelectorAll("blockquote .katex").length,
    ).toBeGreaterThan(0);
  });
});

// The brief's item 5, and the reason for the singleDollarTextMath
// decision. These two blocks are the measurement the component comment
// refers to -- the second shows what the rejected setting actually does.
// Backs the claim in lib/latexDelimiters.ts that the rewrite has to run
// on the source string rather than as a remark plugin. If this ever
// stops holding, the whole module is unnecessary.
describe("why the rewrite happens before parsing", () => {
  test("CommonMark eats the backslash before an mdast plugin could see it", () => {
    const { container } = render(
      <ReactMarkdown
        remarkPlugins={[
          remarkGfm,
          [remarkMath, { singleDollarTextMath: false }],
        ]}
        rehypePlugins={[rehypeKatex]}
      >
        {"Since \\(E = mc^2\\) holds."}
      </ReactMarkdown>,
    );
    // Not "\\(E = mc^2\\)": the escapes are already resolved, so the
    // delimiters no longer exist in the tree a plugin would walk.
    expect(container.textContent).toBe("Since (E = mc^2) holds.");
  });
});

describe("display mode follows where the equation sat", () => {
  // .katex-display is the centred, own-line presentation. An equation on
  // its own gets it; one inside a sentence must not, or the prose breaks
  // apart around it.
  test("$$ on its own lines is display math", () => {
    const { container } = render(
      <MarkdownResponse content={"Given:\n\n$$\nE = mc^2\n$$\n"} />,
    );
    expect(container.querySelectorAll(".katex-display")).toHaveLength(1);
  });

  // Task U70 (U69-D3): the katex that typesets answers is the one
  // rehype-katex loads. This pins what its output must hold for an
  // equation on its own line, so a change of that katex (an npm override
  // or a new release) cannot quietly change how answers look.
  test("a $$ formula on its own line: KaTeX's display output, with MathML and the source kept", () => {
    const source = "\\frac{1}{2} m v^2 + \\sqrt{x}";
    const { container } = render(
      <MarkdownResponse content={`Energy:\n\n$$\n${source}\n$$\n`} />,
    );
    const display = container.querySelectorAll(".katex-display");
    expect(display).toHaveLength(1);
    const katexRoot = display[0].querySelector(".katex")!;
    expect(katexRoot).not.toBeNull();
    // The two halves KaTeX always writes: MathML for screen readers and
    // the HTML the reader sees.
    expect(katexRoot.querySelector(".katex-mathml math")).not.toBeNull();
    expect(
      katexRoot.querySelector(".katex-mathml math")!.getAttribute("display"),
    ).toBe("block");
    expect(katexRoot.querySelector(".katex-html")).not.toBeNull();
    // The typeset pieces of this formula.
    expect(katexRoot.querySelector(".katex-html .mfrac")).not.toBeNull();
    expect(katexRoot.querySelector(".katex-html .sqrt")).not.toBeNull();
    expect(katexRoot.querySelector(".katex-html .msupsub")).not.toBeNull();
    // The source survives as the TeX annotation (copying the formula).
    expect(
      katexRoot
        .querySelector('annotation[encoding="application/x-tex"]')!
        .textContent!.trim(),
    ).toBe(source);
    expect(container.querySelector(".katex-error")).toBeNull();
    expect(visibleText(container)).not.toContain("$$");
  });

  // Task U70 (U69-D3): MarkdownResponse loads the stylesheet of
  // pact-web's own katex, but the markup comes from the katex that
  // rehype-katex loads. From task 64 on these were two versions (0.18.9
  // or 0.19.x against 0.16.47), and KaTeX 0.18 renamed its layout
  // classes (base, strut and sizing became katex-base, katex-strut and
  // katex-sizing): 124 rules of the stylesheet matched nothing, and
  // superscripts and subscripts showed at full size ("mc2"). The npm
  // override in package.json makes both one katex; this keeps them one.
  test("the KaTeX stylesheet pact-web loads styles the markup it gets: superscripts shrink", () => {
    const css = readFileSync(
      createRequire(import.meta.url).resolve("katex/dist/katex.min.css"),
      "utf8",
    );
    const styled = (selector: string) =>
      new RegExp(
        selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w-])",
      ).test(css);
    const { container } = render(
      <MarkdownResponse content={"Energy:\n\n$$\nE = mc^2\n$$\n"} />,
    );
    // Each row of the formula sits in a "base" span with a "strut".
    const base = container.querySelector(".katex-html > span")!;
    const baseClass = [...base.classList].join(".");
    expect(styled(`.katex .${baseClass}`), `.katex .${baseClass}`).toBe(true);
    // The superscript's size comes from its sizing class.
    const sized = container.querySelector('.katex-html [class*="reset-size"]')!;
    const sizing = [...sized.classList].filter((c) => c !== "mtight").join(".");
    expect(styled(`.katex .${sizing}`), `.katex .${sizing}`).toBe(true);
  });

  test("\\[...\\] on its own is display math", () => {
    const { container } = render(
      <MarkdownResponse content={"Given:\n\n\\[ E = mc^2 \\]\n"} />,
    );
    expect(container.querySelectorAll(".katex-display")).toHaveLength(1);
  });

  test("\\(...\\) mid-sentence is inline, not display", () => {
    const { container } = render(
      <MarkdownResponse content={"Since \\(E = mc^2\\), mass is energy."} />,
    );
    expect(typeset(container)).toBe(1);
    expect(container.querySelectorAll(".katex-display")).toHaveLength(0);
    // The sentence must still read as one sentence.
    expect(visibleText(container)).toContain(", mass is energy.");
  });

  test("a matrix with \\\\ row separators survives the rewrite", () => {
    const { container } = render(
      <MarkdownResponse
        content={
          "Given:\n\n\\[ \\begin{matrix} a & b \\\\ c & d \\end{matrix} \\]\n"
        }
      />,
    );
    expect(container.querySelectorAll(".katex-display")).toHaveLength(1);
    expect(visibleText(container)).not.toContain("\\begin");
  });

  test("two equations in one paragraph both render", () => {
    const { container } = render(
      <MarkdownResponse
        content={"Compare \\(a^2\\) with \\(b^2\\) directly."}
      />,
    );
    expect(typeset(container)).toBe(2);
  });
});

describe("dollar signs in prose", () => {
  test("currency is left completely alone", () => {
    const { container } = render(
      <MarkdownResponse
        content={"It costs $50 and $60 total, or $1,200 a year."}
      />,
    );
    expect(typeset(container)).toBe(0);
    expect(container.textContent).toContain("$50 and $60 total");
    expect(container.textContent).toContain("$1,200");
  });

  test("a lone dollar amount is untouched", () => {
    const { container } = render(<MarkdownResponse content={"Costs $50."} />);
    expect(typeset(container)).toBe(0);
    expect(container.textContent).toContain("$50.");
  });

  // Why singleDollarTextMath is off: with it ON, the sentence above
  // silently becomes an equation. Rendered here with the rejected
  // configuration so the trade-off is demonstrated rather than asserted
  // in a comment.
  test("MEASURED: the rejected setting really does mangle currency", () => {
    const { container } = render(
      <ReactMarkdown
        remarkPlugins={[
          remarkGfm,
          [remarkMath, { singleDollarTextMath: true }],
        ]}
        rehypePlugins={[rehypeKatex]}
      >
        {"It costs $50 and $60 total."}
      </ReactMarkdown>,
    );
    // "$50 and $" is parsed as inline math.
    expect(container.querySelectorAll(".katex").length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("$50 and $60 total");
  });
});

describe("existing markdown still renders", () => {
  test("headings, lists, tables and code are unaffected", () => {
    const { container } = render(
      <MarkdownResponse
        content={
          "# Title\n\n- one\n- two\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```js\nconst x = 1;\n```\n"
        }
      />,
    );
    expect(container.querySelector("h1")?.textContent).toBe("Title");
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(container.querySelector("pre code")?.textContent).toContain(
      "const x = 1;",
    );
  });

  test("dollars inside a code block stay literal", () => {
    const { container } = render(
      <MarkdownResponse content={"```\ntotal=$50 and $60\n```\n"} />,
    );
    expect(container.querySelector("pre code")?.textContent).toContain(
      "total=$50 and $60",
    );
    expect(typeset(container)).toBe(0);
  });

  // The normalizer rewrites \\( and \\[ on the raw source, so it has to
  // step over code regions or it corrupts the one place where those
  // characters are meant to be read literally.
  test("LaTeX delimiters inside a fenced code block stay literal", () => {
    const source = [
      "```",
      "escape it as \\(x\\) in the source",
      "```",
      "",
    ].join("\n");
    const { container } = render(<MarkdownResponse content={source} />);
    expect(typeset(container)).toBe(0);
    expect(container.querySelector("pre code")?.textContent).toContain(
      "\\(x\\)",
    );
  });

  test("LaTeX delimiters inside an inline code span stay literal", () => {
    const { container } = render(
      <MarkdownResponse content={"Write `\\(x\\)` to get inline math."} />,
    );
    expect(typeset(container)).toBe(0);
    expect(container.querySelector("code")?.textContent).toBe("\\(x\\)");
  });

  // Streaming sends partial content; an unterminated delimiter must not
  // throw, the way the component comment already promises for markdown.
  test("a half-arrived equation does not throw mid-stream", () => {
    expect(() =>
      render(
        <MarkdownResponse content={"The Lagrangian is:\n\n$$\\frac{1}{2} m"} />,
      ),
    ).not.toThrow();
  });

  test("a half-arrived \\(...\\) does not throw mid-stream", () => {
    expect(() =>
      render(<MarkdownResponse content={"Since \\(E = mc"} />),
    ).not.toThrow();
  });

  // Measured across every 3-character frame of a response containing one
  // equation: without this, "$$\\nL = \\frac" rendered a red katex-error
  // span, so every equation flashed red on its way in.
  test("no frame of a streaming response renders a KaTeX error", () => {
    const full =
      "The Lagrangian is:\n\n$$\nL = \\frac{1}{2} m v^2\n$$\n\nDone.";
    for (let i = 1; i <= full.length; i += 1) {
      const { container } = render(
        <MarkdownResponse content={full.slice(0, i)} />,
      );
      expect(
        container.querySelectorAll(".katex-error"),
        `frame ${i}: ${JSON.stringify(full.slice(0, i))}`,
      ).toHaveLength(0);
      cleanup();
    }
  });

  test("an unclosed $$ stays literal, then typesets once it closes", () => {
    const partial = render(<MarkdownResponse content={"$$\nE = mc^2"} />);
    expect(typeset(partial.container)).toBe(0);
    expect(partial.container.textContent).toContain("E = mc^2");
    cleanup();

    const complete = render(<MarkdownResponse content={"$$\nE = mc^2\n$$"} />);
    expect(typeset(complete.container)).toBe(1);
  });

  // Genuinely broken LaTeX -- not a partial -- should still be reported
  // in place rather than silently dropped or taking the response down.
  test("invalid LaTeX does not blow up the whole response", () => {
    const { container } = render(
      <MarkdownResponse content={"Before.\n\n$$\n\\frac{1}{\n$$\n\nAfter."} />,
    );
    expect(container.textContent).toContain("Before.");
    expect(container.textContent).toContain("After.");
    expect(container.querySelectorAll(".katex-error")).toHaveLength(1);
  });
});
