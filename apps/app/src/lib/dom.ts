// Type guards for DOM values that arrive loosely typed (event targets, the active element).

export const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "nodeType" in value;

export const isElement = (value: unknown): value is Element =>
  isNode(value) && value.nodeType === 1 && "getBoundingClientRect" in value;

export const isHTMLElement = (value: unknown): value is HTMLElement =>
  isElement(value) && "focus" in value && "dataset" in value;

export const isInputElement = (value: Element): value is HTMLInputElement =>
  value.tagName === "INPUT";
