// The starter templates every workspace may add (docs/adr/0015-documents-and-signing.md): plain,
// generic agreements written for Basewyse, a starting point and not legal advice. A lawyer in the
// agency's country should read them before they are used.
import type { FieldDefinition, TemplateKind } from "@basewyse/db/documents";

import { contractor } from "./contractor.ts";
import { msa } from "./msa.ts";
import { nda } from "./nda.ts";
import { sow } from "./sow.ts";

export { STARTER_LIB, STARTER_LIB_PATH } from "./lib.ts";

export interface StarterTemplate {
  key: string;
  name: string;
  kind: TemplateKind;
  description: string;
  fields: Array<FieldDefinition>;
  source: string;
}

export const STARTER_TEMPLATES: ReadonlyArray<StarterTemplate> = [msa, sow, nda, contractor];
