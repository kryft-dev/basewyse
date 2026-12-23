# Documents and signing

Basewyse runs an agency's contracts and records, so that an agency keeping them in a Typst repository (Kryft's own `internal` repo was the model) can import its templates unchanged and retire the repository. This records how documents are made, signed and locked.

## Rendering

- **Typst on the server.** The Docker image carries one pinned Typst release (0.15.1, checked against GitHub's published SHA-256 for each architecture). `packages/api/src/typst.ts` writes a project to a fresh temporary folder, runs `typst compile --root <folder> --ignore-system-fonts`, and removes the folder. At most `TYPST_CONCURRENCY` (2) compiles run at once, each for at most `TYPST_TIMEOUT_MS` (30 s). The creation date is fixed per document, so rendering the same thing twice gives the same bytes. Without Docker, install the same Typst or set `TYPST_BIN` (README, "Documents").
- **The project layout of a contracts repository.** `templates/<key>/v<N>.typ` is a template version and defines `render(...)`, one named parameter per field; `lib/`, `assets/`, `fonts/` and `data/` are the workspace's template files (`data/` for data a template reads, such as the blank party a `render` default names, since Typst evaluates defaults even when the argument is given; the document's own data files win); `data/company.yaml` is the legal profile as it stood on the document's date; `data/parties/<slug>.yaml` each party's public details; `main.typ` imports the version and calls `render`. Every template version is in the project at its path, so a template may import another (an amendment the agreement it amends). A party with no identity number on record reads `[ID number]` where a template asks for one. YAML is written as JSON, which YAML reads.
- **Fields are data, never source.** A version declares typed fields: text, rich text, date, money, party, and company fact. Values go to Typst in `data/basewyse.json` and are read with `json(...)`. Dates and money arrive written out ("4 December 2026", "USD 1,200.00"), a party as its data file, a company fact from Records. Rich text is evaluated as Typst markup with `#`, `$`, `<`, `>` and `@` escaped, so a field can never run code. Anything not yet executed gets DRAFT across every page.
- **Versions are frozen.** The database refuses to change or delete a template version (migration 0015). New terms are a new version; a draft may move to a newer version of its own template, never a sent one.
- **Starters.** Four generic templates written for Basewyse (an MSA, a SOW, a mutual NDA, a contractor agreement) and their library `lib/basewyse.typ` can be added to any workspace. They are a starting point, not legal advice.
- **Sample previews.** A stored version or a built-in starter can render a DRAFT PDF using synthetic typed fields, sample parties and a dated sample legal profile. Stored versions use the workspace's template files. The preview reads no live party details or Records and creates no document, version or signature. The API surfaces missing sample fact paths and compiler diagnostics.

## Parties

A party is a company in its role on documents: client, agency partner, vendor, contractor, advisor or authority, with its country, and `individual` for a person working alone. The company row holds only what the party could share publicly. Identity numbers (a passport, a national ID) and tax numbers live in `party_restricted`, each kind behind its own permission (`party.identity.*`, `party.tax.*`), never in the portal, each entry with the reason it was recorded, never changed (a correction is a new entry). Every read and entry goes in the audit log (`audit_event`). A template sees a party's identity number only if its source uses `id_number` and whoever sends it may see identity numbers; otherwise it reads `[restricted]`.

A party signer's line can copy the name, email and title of an active contact with an email address. The contact's company must be a party named on the document. The document stores those details on the signer line as a snapshot. Contact edits and archiving leave the snapshot intact, including on sent and executed documents. Choosing a contact requires `contact.view.all` in addition to `document.create`. A newly selected contact and a nominated client member must share the same email address and company. A contact line without a nominated member can be signed by an eligible client member of the company whose verified email matches the snapshot. A contact record grants no signing or portal access.

## Documents

A document is a template version bound to parties, with filled fields, links to a company, deal, project or invoice, and `amends`/`supersedes` links to executed documents; or an uploaded PDF. Statuses: draft, in review, sent, partly signed, executed, superseded, void, expired. `DOCUMENT_MOVES` in `packages/db/src/documents.ts` lists every move, and the database function `document_status_moves` (migration 0017) refuses any other; a test checks the two agree. A document out for signing keeps its terms: the database refuses changes to its fields, template, party or version until it is withdrawn to draft.

Each document gets a green, yellow or red review flag before it goes out (`document.review`); red stops sending. Comments may be written by an AI agent and are marked as such; only a person sets the flag.

The reading view keeps review comments beside the document. A comment can refer to a field on a specific template version or a page on a frozen PDF version. Anchors stay with the comment when a newer version is sent. Portal members' first view of each version goes on the audit trail.

Country rules are data (`packages/db/src/countries.ts`): a starter pack for the UK, the EEA, the US and Pakistan, each saying which add-ons a document with a party there needs (a DPA when processing personal data, the UK IDTA or EU SCCs when personal data leaves for a country without adequacy) and which personal details belong only in the restricted field. A document shows each party's add-ons as a checklist, ticked when the party has a document from a template with the add-on's key. It is marked everywhere as not legal advice.

## Signing and the lock

- **Sending freezes a version.** The PDF rendered without DRAFT is stored in `document_version` with its SHA-256. A check constraint makes the stored hash the hash of the stored bytes, and a trigger never lets a version change. PDFs live in Postgres, not the file store, so the database itself can lock them.
- **Signers are ordered.** Drafts and documents in review can replace and reorder signer lines. A party line names a party on the document, and a named member belongs to the side they sign for. Sending freezes the signer list until withdrawal.
- **Secondary parties sign on paper.** The document reaches only its primary company in the portal. A draft that names a secondary company as a signer can be rendered for paper signing and filed as a signed scan once all parties have signed.
- **Signatures** (`document_signature`) are made against the version out for signing and carry its hash, the typed name, consent, the time, the caller's address and user agent. A trigger refuses a signature for any other version. A new version sent needs new signatures.
- **Consent is version-specific.** Staff and portal clients submit the PDF version they displayed to the signer. Under the document lock, the API checks it is still the version awaiting a signature.
- **Who signs.** A client member with `portal.documents.sign` signs for their own company, on a line assigned to them or open to a permitted signer. A team member with `document.sign_on_behalf` signs on an agency line assigned to them or open to a permitted signer. The CEO preset grants this permission independently of workspace ownership, and owners can also sign. See [ADR 0014](0014-roles-and-permissions.md#ceo-signing-permission) for the upgrade of existing CEO roles. Requests from an AI agent are refused in code (`refuseAgent`): a request carrying the `Basewyse-Agent` header, or one ee/'s per-agent tokens identify through `extendAccess({ identifyAgent })`. Agents never sign or send.
- **Executing.** When the last signer signs, the server, as its own work and holding the document's row, makes the executed PDF: the signed version's pages, untouched, followed by a signing record (who, for whom, how, when, from where, and the hash signed). It stores that as a version, sets `executed_sha256`, and the document is locked: the trigger lets it change only to superseded or expired. A signed scan of a paper signature (`document.uploadSigned`, also `document.sign_on_behalf`) is executed as it is. Executing supersedes the document it replaces and, if it says so (SOWs and contracts on a deal do by default), wins its deal. The manual win stays for `deal.win`.
- **Opening a PDF** checks it against its hash first; a mismatch is never handed out.
- **Following up.** A person with `document.send` can remind pending signers. The worker checks each recipient's live membership, access, signing permission and unsigned line before sending. There is one reminder per recipient and PDF version per UTC day.
- **Expiry.** A document remains open through its expiry date in UTC. The worker expires documents awaiting signatures and executed documents, including scans. It takes the same row lock as signing, seals a version whose last signature already committed, and keeps all versions, audit events and signatures.

## Records

The legal profile is dated facts (`record_fact`): a change is a new row from a date, so documents read the facts as of their own date. Templates read them through `record_facts_on`, a `SECURITY DEFINER` function, whatever the renderer's own permissions; browsing them needs `records.view`. Statutory records keep their original file names and SHA-256 in the file store (`FILES_DIR`, a Docker volume, or any S3-compatible bucket with `FILES_STORE=s3`: [ADR 0018](0018-production.md), "Files") and are archived, never deleted. Resolutions are numbered per workspace with no gaps and link to what they authorise. Policies are versioned and each member acknowledges a version.

## Proposals

A proposal is a document made from a deal, prefilled from it. It becomes the SOW: in place while it is a draft, or as a new SOW draft once sent.

## Not yet

Distribution packs and playbooks, an in-app template editor that writes Typst, and per-workspace country rules.
