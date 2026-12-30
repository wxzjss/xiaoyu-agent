# Image Generation

The decision layer for still images (tool `ImageGen`): scene identification, prompt details, aspect ratio and size, fidelity, and quantity discipline. When to ask, reference material, failure handling, and delivery rules are in SKILL.md "ImageGen / VideoGen Rules" and are not repeated here.

Route first; the following requests are not handled in this layer:

- Text / watermark removal, enhancement, beautification, restoration, matting → `buddy-image-processing`.
- A downloadable 3D model file (GLB / OBJ, and so on) → the `3d` command in SKILL.md. Images such as "3D-rendered style" or "figurine mockups" still belong to this layer.
- Logo, brand mascot / IP character, full brand VI package, IP merchandise extension → `references/brand-design.md`; do not do a shallower version here.

## Scene References

| reference | When to load |
|---|---|
| `references/image/ecommerce-detail.md` | Amazon A+, e-commerce detail page module images, product detail images |
| `references/image/series-consistency.md` | **When the same subject identity (character, product, IP) recurs across several artifacts**, or the user explicitly asks for a matching set or series. Several images that only share a style do not need it (Section 5). Orthogonal to scene references; can be loaded alongside them |

If the user just wants an ordinary image, poster, or illustration → load no reference and follow this document.

### Boundaries Between Adjacent Scenes

- **E-commerce detail images** ≠ carousel main images ≠ listing copy. Detail images are below-the-fold modular storytelling.
- **App icon** ≠ Logo ≠ UI icon set. An app icon is square, single-focus, and used by the system; a Logo is a brand mark (→ `references/brand-design.md`); a UI icon set is a set of small functional icons (not done in this layer).
- **Ordinary poster / illustration** ≠ brand materials. Anything that must stay consistent with a whole set of brand assets belongs to the brand layer; a single image with no brand consistency involved is done directly in this layer.

---

## 1. Prompt Details

General prompt rules are in SKILL.md. Specific to images:

- Dimensions to fill in for a vague request: subject, action/state, environment and scene, visual style, lighting and composition, color and mood, rendering details.
- Keep on-image text short, generously spaced, and high-contrast so the model renders it clearly. Dense small text gets blurred.

---

## 2. Aspect Ratio and Size

- Infer from the task intent: portrait / vertical composition → portrait; landscape / horizontal composition → landscape; everything else → square.
- When the scene locks an exact size, the scene wins, and **write the exact size into every prompt** — the model follows a size stated in the prompt more reliably than the aspect ratio parameter alone.
- When a set of images must be coherent, **the format must be uniform across the whole set**; no drifting from image to image. Inconsistent formats are the most common reason a set falls apart.

---

## 3. Fidelity

Objects that require fidelity (products, clothing, marks, characters) must never be changed. State explicitly in the prompt: keep the object's shape, proportions, material, color, marks, and the real text on it unchanged; change only the scene, layout, annotations, and context.

---

## 4. Series Consistency

When the same IP / character / product / subject identity must recur across multiple images, or the user explicitly asks for "a set / series" of matching materials, they are **not independent**: sending several pure text-to-image requests in parallel lets each drift on its own. In that case read `references/image/series-consistency.md` and follow the anchor chain. If the user just wants several images in the same style with no recurring subject, generate directly in the consistent-set mode of Section 5.

---

## 5. Quantity Discipline

- Generate the quantity the request gives; do not add more on your own.
- No quantity specified → generate **1** image.
- Generate more only when the user asks for multiple options, such as "give me a few options / different styles" — and differentiate the prompts by the modes below.

### How to Differentiate Prompts for Multiple Images

- Variant mode (the user wants "different options/styles/directions"): each image explores a different look, but all share a fixed **style anchor** (the same style/tone/composition keywords) and differ only in local elements.
- Consistent-set mode (the user wants several images in a unified style, with no variant signal): lock a core style description and reuse it across images, adjusting only the specific content, and still generate directly. **Default to this mode when unsure.** Use the anchor chain from Section 4 only when there is a recurring subject.

---

## 6. General Visual Quality

When a scene reference has its own visual standards, it wins. Without a scene, follow these baselines:

- Clear subject — one main visual focus per image; do not pile up multiple elements competing for attention.
- Intentional composition — rule of thirds, centered (product subject), diagonal (dynamism), frame within a frame (focus); pick one and follow through.
- Lighting with a source — state the key light direction and mood (soft and even / hard contrast / rim backlight); do not vaguely write "nice lighting".
- Background serves the subject — a neutral or controlled background makes the subject pop; avoid noise and cluttered textures, which blur into a mess when scaled down.
- Restrained text density — do not fill the frame with visible text; leave white space intentionally.
