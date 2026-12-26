import type { EditorTheme, MarkdownTheme } from "@earendil-works/pi-tui";
import chalk from "chalk";

export const accent = chalk.cyanBright;
export const muted = chalk.dim;

export const editorTheme: EditorTheme = {
  borderColor: accent,
  selectList: {
    selectedPrefix: accent,
    selectedText: chalk.bold,
    description: muted,
    scrollInfo: muted,
    noMatch: muted,
  },
};

export const markdownTheme: MarkdownTheme = {
  heading: accent.bold,
  link: accent.underline,
  linkUrl: muted,
  code: chalk.yellow,
  codeBlock: chalk.greenBright,
  codeBlockBorder: muted,
  quote: chalk.italic,
  quoteBorder: muted,
  hr: muted,
  listBullet: accent,
  bold: chalk.bold,
  italic: chalk.italic,
  strikethrough: chalk.strikethrough,
  underline: chalk.underline,
};
