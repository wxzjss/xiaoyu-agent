# E-commerce Detail Images / Amazon A+ Modules

Start from the user's real product photo and produce a stack of detail-page module images in one unified format that stack into a full page.

## Non-Negotiable Premise: Product Base Image Fidelity

This scene exists for fidelity: every module derives from the same product base image; the product itself must not change. When the base image is the user's real photo, this is also an e-commerce compliance requirement, not a style choice.

Where the base image comes from (settle this before starting):
- The user provided a real product photo → use it directly; it is the single source of truth
- The user did not provide one → ask for a real photo first; if the user genuinely cannot provide one (no physical product yet / concept product), with their consent generate a product base image first, lock it once the user confirms, and derive every later module only from it

Every module's generation request must include this base image. Never downgrade to pure text-to-image — that makes every module draw a different product. If the base image cannot be passed in, stop the whole scene before generating any module: explain that product consistency cannot currently be guaranteed, and detail images cannot be delivered under that condition.

## Scope Boundaries

Do: detail page / A+ module images (below-the-fold module narrative).

Do not do (these are other scenes or other deliverables):
- Carousel main images (hook images readable as thumbnails) — that follows a different logic: high impact, little text
- Listing copy (title / five bullets / description / backend keywords) — that is a text deliverable, not images
- Keyword research, spreadsheet files

| This scene (detail modules) | Not — carousel main image | Not — copy | Not — invented product |
|---|---|---|---|
| Below-the-fold module narrative | Hook readable as a thumbnail | Title / five bullets / backend copy | A redesigned product |
| Editorial, more text allowed | High impact, little text | Text deliverable | The user's real product |
| Complete buyer-concern progression arc | Single eye-catcher | Spreadsheet / fields | Faithful to the real photo |

---

## 1. Unified Format — The First Thing That Makes the Stack Read as "One Page"

A passing detail page is not a few scattered feature banners; it is one continuous page stacked from equal-width modules. Get this wrong and even beautiful individual images look like a pile of unrelated posters. Lock this before rendering:

Lock one format for the whole set. Generate every module at exactly the same size, not merely the same width. A common standard detail module is landscape (ratio about 1.6:1); when a wide format is needed, use a wider format with the same height. No module may drift to another size or ratio — no portrait, no square, no "taller strip". Write the exact size into every module prompt (the model follows a size stated in the prompt more reliably than an aspect-ratio parameter alone).

Build with standard module layouts; do not improvise. Every module should be recognizable as one of the following:

- Brand hero image — full-width lifestyle / hero image + logo + one headline (overlaid text or side panel)
- Image-text split — image on one side, headline + short paragraph on the other; alternate left and right down the page to create rhythm
- Image grid (3–4 cells) — one row of equal-sized cells, each with a short label (use-case / styling grid)
- Icon + text row — one row of 4–6 icons with short selling-point labels, no product image
- Comparison — a fair, specific before/after or versus a competitor (use only when a fair comparison exists)
- Specs / size — fit information beside a lifestyle image, presented in a drawable form (see below)

Lock the layout first, then fill in the content. Decide in the planning stage which layout each module uses; do not invent a new layout for each module on the spot, and do not force every module into the same one.

## 2. Design Graphic-Dense Elements in "Drawable" Forms

Image generation is extremely unreliable at dense multi-row tables, precise icon grids, and leader lines anchored at exact positions — they come out blurry, and this is the top reason output "does not look like a real detail page". Without a code-composited layer, do not ask the model for these precise forms; design around them:

- Size / specs → use a size band: a few large, generously spaced labeled numbers on a clean strip (such as "Newborn · 5–8 lb" / "0–3M · 8–12 lb"); do not use a dense multi-row, multi-column table. When the real size ranges span many rows, combine them into a few representative ranges.
- Icons / selling points → one row of 4–6 clean icons, short labels, generous spacing; do not use a tight, precise 2×3 grid; keep each icon simple and in a consistent style.
- Callouts / detail markers → place numbered badges beside the details (1, 2, 3, each with a short label); do not use pixel-anchored leader lines; place badges in empty space, never over a face.
- Text → keep headlines / subheadlines / captions short, with high contrast and enough empty space. Avoid fine small text that will blur.

Rule of thumb: if a form only looks good with pixel-level precision, replace it with a looser form the model can draw clearly.

---

## 3. Module Slot System (Narrative Arc)

Plan one progressive storyline; each module answers a different buyer concern (never repeat the same selling point). Pick only the subset the product truly needs; not all of them are required:

| Slot | Content |
|---|---|
| Brand / value hero image | Credibility and category positioning |
| Problem / solution | The buyer's pain, then the product's answer |
| Core selling point + proof | Claim + visual proof (deeper than the carousel) |
| Structure / detail explanation | How the mechanism works and why it is reliable |
| Scene extension | The product in different scenes, for different people |
| Specs / size | Dimensions, ranges, compatibility, load capacity |
| Installation / care / FAQ | Only when these are real buyer concerns |

Rhythm rule: if two modules say the same thing, merge them (for example load capacity + steel thickness = one durability module), or drop one. Do not pad with weak modules.

### Buyer Decision Logic (Plan Before Rendering)

First map out the progression of buyer concerns, then pair each concern with one module:

1. Is it right for me? (fit, size, capacity)
2. Is it stable / safe / reliable? (structure, materials, proof)
3. What can I actually do with it? (versatility, modes)
4. Is it worth the space / the price? (durability, value, does it fit my home)
5. How do I use it? (installation, adjustment, care)

For each module write clearly: concern (what the buyer is hesitating about) → claim (what they should believe after seeing it) → proof (what in the image makes it credible). Merge related claims; skip concerns already answered or that cannot be supported.

---

## 4. Category Adaptation — Apparel / Fashion

The slots above are written in hard-goods language (dimensions, capacity, does it fit my home). When the product is apparel, footwear, or a wearable accessory, the override rules below take precedence over the general guidance:

### Full-Body Model Required

Every module whose subject is apparel must present the garment on a complete, head-to-toe, naturally posed model — no cropping from the neck down, no floating / flat lay garments, no headless mannequin. This rule exists precisely to block that failure.

The only exception: a dedicated detail module that is itself a row of 3 macro close-ups (no full-body model), which is its correct form. This rule applies to every other apparel module (hero image, scene, size).

### Apparel Consistency

Every prompt that presents the garment must state: *reproduce this garment from the reference image exactly — do not change the color, do not change the pattern, do not change the cut, do not restyle or redraw it, and keep it exactly identical across all modules*. And attach the same reference image every time.

### Apparel Module Mapping

- Brand hero image — logo + one material / core selling point headline + a full-body model wearing this garment as the hero image + only the real logo
- Selling-point icons — one emotional headline + one row of 4–6 clean icons with short labels (fabric, cut, occasion, care)
- Detail close-ups — render as 3 side-by-side macro close-up cells, each a tight crop of a different craftsmanship detail (stitching, weave, neckline, waistband, hardware, lining), each cell with one short selling-point label. Do not try to embed 3 small macro windows inside one hero image — the model cannot draw that composite structure reliably and will collapse the small windows into text. Generate a clean row of 3 separate close-ups. Each of the 3 close-ups corresponds to one written selling point. Never fewer than 3 different detail close-ups.
- Scene / styling grid — one headline + 3–4 full-body model images in different scenes / occasions, each with a context label
- Size — one full-body lifestyle model image + one drawable size band. Use the brand's real size range numbers; for slim-fit styles / kidswear also add height and weight ranges to reduce returns

### Minimum Apparel Module Count

Every apparel / footwear set must have a size module — it is the single biggest lever against returns and must never be cut as a "weak module". So an apparel detail set has at least 4 modules: hero image + at least one proof module (detail close-ups and/or selling-point icons) + styling occasions + size.

Never deliver a 3-module apparel set missing the size module. When real size range numbers are not available, ask the user; do not skip this module, and do not invent sizes.

### Apparel Compliance Red Lines

- Use the real fabric name (for example "bamboo viscose" rather than "bamboo fabric")
- Do not make unverified performance / eco / safety claims
- Use only real size ranges; never invent sizes

---

## 5. Layout and Text

### Text Hierarchy: Every Module with Text Has Three Tiers

Do not deliver modules with only one short headline. Write the actual copy for each tier before rendering:

1. Headline — 2–5 words, largest, functional benefit (for example "Soft, skin-friendly fabric")
2. Subheadline — one complete benefit sentence, medium weight (for example "Soft, skin-friendly fabric keeps the whole family comfortable all season.")
3. Caption / supporting line — one short reassurance or spec line, smallest

Add callouts as well, wherever parts are labeled. Only pure lifestyle / hero images may drop to two tiers; specs / size modules use the size band as body text.

Before rendering, write all three tiers of copy into every prompt, not just one headline. Keep every tier short with generous spacing.

### Layout Decisions (Per Module)

Make one deliberate layout decision for each module; do not run one template across the whole set:

- Headline — use when the module introduces a new concept or a narrative turn; skip it when the image speaks for itself (lifestyle scenes, macro details). Write headlines in functional-benefit language, not poster slogans, and every headline must have visual proof.
- Detail module — a row of 3 macro close-ups (see above). Other modules use 2–4 numbered badges beside the details, varying the treatment across modules (badges, side color bars, inline labels).
- Size / dimensions — only in a dedicated fit / specs module, using the size band; do not cram them into lifestyle scenes.
- Comparison — use only when fair, specific, and non-infringing; avoid generic "traditional way vs. new way".
- Three layers of depth — foreground hook (detail / number / badge) → midground product proof → background context.
- Text density — a bit more text than the carousel is fine, but keep visible text at about 25–30%; leave empty space deliberately.
- Editorial vs. technical — use editorial (warm, narrative) for brand / problem / scene; use technical (clean, diagrammatic, light gray) for specs / structure; use a mix for core claims with proof.

### Color and Label Variety

- Take the accent color from the product, brand identity, category conventions, or the user's references — there is no fixed default. Use the accent color on one keyword / number / structural element; do not spread it across every line of text.
- High contrast between text and background; neutral backgrounds (white / light gray / warm tones) make the product and accent color pop; vary the scenes, do not make the whole set monotonous.
- Vary the label system by module role (large accented claim / thin size line / colored compatibility bar / round detail bubble / icon+text stack / text-free lifestyle). Assign different label treatments to different modules during planning; if every module uses small black labels on white, the whole set will look auto-generated.

---

## 6. Lock the Design System (Lock Once, Reuse Verbatim Across the Set)

Before rendering, lock a small design system, record it in the plan, and repeat the same set of tokens in every module prompt:

- Format size (lock this first) — one fixed size for the whole set, written into every prompt. This is the key token that makes the stack read as one page; it must not drift per module.
- Layout of each module — decide which standard layout to use during the planning stage
- Visual style keywords — 3–5 mood words + one sentence on lighting / atmosphere
- Color system — primary / secondary / accent / background. Use the accent color in only one place per module
- Type system — one heavy sans-serif for headlines, one regular sans-serif for body; decide the color for each text tier and keep it consistent across modules
- Visual language — recurring decorative motifs and icon style, reused so the modules read as one set
- Quality — require resolution high enough that headlines / labels remain readable

### Never Draw Specs into the Picture

The values above are instructions for you, not on-image content. When rendering, color codes, font names, section heading words, field label words ("title", "subtitle", "size chart"), structural notes, or prompt text must not appear on the image. Only real customer-facing copy (the actual headline / subheadline / caption / labels / size numbers) may appear.

Write `Soft, skin-friendly fabric` on the image, not `Title: Soft, skin-friendly fabric`.

---

## 7. Reference Image Fidelity Handoff (The Core of This Scene)

> The general anchor chain and series consistency methods are in `references/image/series-consistency.md`. This section covers only this scene's product fidelity requirements.

Product consistency depends entirely on handing the product base image to generation as a reference image:

1. Treat the product base image (the user's real photo, or a generated image the user confirmed) as the single source of truth.
2. Generate every module from the base image — attach that image as-is as the reference; never restate it in text only, never use "the previous product".
3. Every module prompt states: keep the product's exact appearance — shape, proportions, materials, colors, markings, real text on the product — unchanged; change only the scene, layout, callouts, and context. Do not redesign or restyle the product.
4. When the user provides several product angles / variants, use the most representative one as the main baseline and the rest as auxiliary references. When the number of reference images is capped, handle it per SKILL.md "Reference Material" (state the cap, keep the first N, or ask); do not drop any silently.
5. Pure background / scene boards (no product) may be generated from text, but the product must always come from the base image.
6. Apparel: the reference image is usually a flat lay / hanging shot — instruct generation to put the garment on a complete full-body model while keeping the garment's color, pattern, cut, and proportions exactly identical.

If the base image is not settled yet, stop and settle it first via the two paths at the start.

---

## 8. Shot Planning (List Distinct Photos Before Rendering Any Module)

This step blocks the number-one failure of this scene: every module reusing nearly the same product image.

Do not let every module lazily derive the same pose / scene from the real photo again. Before rendering, plan the distinct photos the whole set needs:

1. List every distinct photo, each a different scene, pose, framing, or crop. An apparel set usually means at least:
- One hero lifestyle image (full body, environment A)
- 3–4 scene images, each a genuinely different environment / activity (for example falling asleep in bed / playing on the floor in the morning / outdoors / relaxing on the sofa) — with different backgrounds, poses, and lighting, not the same photo recolored
- At least 3 detail close-ups, each a tight macro crop of a different detail, not another full-body image
- One size / fit full-body image (may differ from the hero image)

2. Deduplicate against the modules: map every photo to the module that uses it. Two modules using the same photo is a red flag — either differentiate them (new scene / pose / crop) or confirm the reuse is intentional. The hero image and size module must not share the same photo.

3. Generate these distinct base photos first, then build the modules from them. Every generated photo must be clearly different from the others — vary environment, camera angle, pose, crop, and lighting, while keeping the product / garment exactly identical.

4. When a module needs multiple cells (such as a 3–4 cell scene grid), generate each cell separately as a different scene; never fill a grid by repeating one photo.

### Organize by Semantic Role, Not by Order

Give each base photo a semantic role name (such as hero, scene-sleep, detail-weave, size-image); one role, one generation request. See SKILL.md "Artifact References" and `references/image/series-consistency.md` for the rules.

The easiest mistake in this scene: one request returns several images, which are then handed out to different modules by return order — the order is not guaranteed to match the intent, and a mismatch mislabels the whole set (the size image paired with detail copy, and so on).

Before rendering starts, record the shot list (role name → scene/pose/crop → which module uses it).

---

## 9. Workflow

### Stage 1 — Gather Requirements and Product Materials
1. Product base image — prefer the user's real photo; if none, ask for one, or with consent generate one first and ask the user to confirm it (see the start)
2. Brand name / product name — when the hero image or headlines need them, fold this into the single question asked before starting; if the user does not provide them, make an unbranded / unnamed version (remove logo elements, change headlines to a neutral generic category name); never invent a brand name, product name, or logo (the same level of compliance red line as altering the product)
3. Selling points / specs (dimensions, materials, capacity, functions, differentiators) — also fold into that single question; if not provided, derive reasonable, non-invented selling points from what is visible in the product image and category conventions, avoiding any unverifiable performance / eco / safety claims
4. Target market and language — on-image text follows the target market by default; follow the user if they want another language / bilingual / no text
5. Brand tone / accent color / reference images (as method references only; never copy competitors)
6. Category (judge from the product image whether it is wearable: apparel → full-body model rules + mandatory size module) and target buyer

### Stage 2 — Buyer Concern Map and Module Plan
1. List the buyer concern progression for this product
2. Pick the subset of slots the product truly needs, each paired with a different concern
3. For each module write concern → claim → proof, merge related claims, skip non-objections
4. Write the actual copy for each module now — headline + subheadline + caption + callouts (real customer-facing copy, in the target language). Do not defer copy until rendering; a module without all three tiers of copy written must not enter rendering

### Stage 3 — Lock the Visual Style
Lock the format size (first), each module's layout, the accent color, and the whole design system. See Section 6.

### Stage 4 — Shot Planning
List distinct photos, deduplicate against modules, assign semantic role names. See Section 8.

### Stage 5 — Generate Base Photos First, Then Build Modules
1. Generate base photos one by one by semantic role (one request per role), derived from the base image, keeping the product consistent
2. Build each module with its assigned base photo, applying that module's layout decision and label treatment
3. Keep the product appearance consistent; vary scene / pose / crop / layout so the modules are clearly different from each other
4. Record which photo each module used, and its concern / claim / proof

### Stage 6 — Delivery
Deliver per SKILL.md "Delivery".

---

## 10. Planning Self-Check (Run Before Rendering)

Details are in the sections above; this lists only the hard requirements most easily missed. Apply them all in the plan and prompts:

- Every module prompt states the same locked exact size (Section 1)
- Every module includes the product base image, and the prompt states the product is unchanged (Section 7)
- The brand name, product name, and logo on the image use only the user's original text; if none was given, make an unbranded version (Stage 1)
- Apparel: full-body model, a size module with real size ranges, at least 4 modules in the set (Section 4)
- In the shot list no two modules share the same photo, and the hero image and size module differ (Section 8)
- The detail module is 3 macro close-ups of different details, each generated separately (Section 8)
