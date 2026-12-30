---
name: buddy-multimodal-generation
description: Generate 3D models or apply template-based image-to-video effects. Use ImageGen 
hidden: true
source: workbuddy-merge
---

# Multimodal Creation and Processing

Use `buddy-multimodal-generation.py` for the following tasks:

| Capability | Command |
|---|---|
| Image-to-video effects | `video-fx` |
| Text-to-3D or image-to-3D | `3d` |

## Routing Rules

- If the user provides an existing image and requests text or watermark removal, enhancement, beautification, restoration, or matting, stop using this skill and use `buddy-image-processing`.
- If the user requests a template-based image-to-video effect, use `video-fx`.
- If the user requests a 3D model, use `3d`. This means a downloadable model file (GLB, OBJ, STL, and so on); 3D-rendered images or figurine mockups are image generation.
- If the user requests text-to-image generation or generative image-to-image creation, use `ImageGen` instead of the scripts in this skill. Before calling it, read `references/image-generation.md`; for brand assets (logo, mascot / IP character, brand identity package, IP merchandise) read `references/brand-design.md` instead.
- If the user requests general text-to-video or image-to-video generation, use `VideoGen` instead of the scripts in this skill. Before calling it, read `references/video-generation.md`.

## Delivery

Applies to every generation in this skill: `ImageGen`, `VideoGen`, `video-fx`, and `3d`.

- Once a generation succeeds, just tell the user it is done and hand over the result (for script outputs, the local path). There is nothing more to do with it.
- If something failed, say which items succeeded and which failed. Never call a submitted job complete, and never fabricate files, paths, or results.
- Only bring up a spec when something the user explicitly asked for could not be met. Do not mention which model was used unless the user named or asked about one. A watermark added by the platform is not part of the artifact; do not mention it.

## ImageGen / VideoGen Rules

These rules apply to `ImageGen` and `VideoGen`. Domain specifics are in the reference read through Routing Rules.

### When to Ask First

- **Simple requests: generate directly, without `AskUserQuestion`.** The request is clear and yields one image or video, or the quantity the user stated. Fill unspecified parameters with defaults (aspect ratio from intent, one item when no count is given).
- Ask once, before generating, only when:
  - the scope is unclear and the candidates differ greatly in size (for example "do my branding": logo only vs. a full identity package);
  - the task is a multi-asset workflow (brand package, logo exploration, mascot, IP merchandise, e-commerce detail set, a series where the same character or product must recur) — confirm what will be produced, how many, the specs, and the materials once for the batch, then finish the batch without asking per item. Several images with a stated count but no recurring subject are a simple request;
  - a required input is missing (for example the product photo for e-commerce detail images);
  - a core requirement exceeds what the tool can do.
- Combine everything that must be asked before starting (missing required info, scope, direction, batch plan) into one `AskUserQuestion` round. Put the specs in the question body, not only inside one option; one question per dimension that really needs a decision.
- Ask again only when the scope grows, a key parameter changes materially, the user asks for a redo, or a not-yet-confirmed batch starts. Confirmations that a domain reference requires (such as locking an anchor) still apply.

### Prompt

- Pass a complete, detailed description through verbatim; if the user says to use their exact words, skip enhancement entirely.
- Enhance a vague request only along dimensions the user left open. If enhancement would change an attribute the user fixed (subject, color, count, gender, breed, copy), raise it instead of deciding.
- With a reference image, describe what to change, not the whole picture again.
- Render requested on-image text exactly as given (content, language, punctuation, case). Never render specs into the picture: color codes, font names, field labels such as "title", dimensions, guides, prompt fragments.

### Reference Material

- Use the attachment references the host provides; never guess file locations. If a required reference is missing, ask for it instead of falling back to text-only generation.
- Pass every reference along. Never drop, sample, or deduplicate silently; if the tool has a limit, state it and keep the first N in the user's order, or ask which to keep. Explain any material that cannot be used and why.
- When references serve different purposes, state each one's role in the prompt (for example "image 1 is the subject, image 2 the style").
- Never replace a reference image, an approved anchor, or a previous final with a text description. With such material at hand, never fall back to pure text-to-image.

### Artifact References

- Read the actual artifact reference from the generation result; never build paths from prompts, times, or indexes.
- In multi-step work, give each artifact a semantic role name (hero, side view, detail-fabric). One role, one generation request. Several images returned by one request are candidates for that same role; never hand them out to different roles by order.
- Use the host's session artifact registry when one exists; otherwise keep the role-to-reference mapping yourself. At the start of a later turn, check that a reference still resolves before using it; if it does not, say so and ask the user to provide it again.
- When the user switches to a different scene mid-conversation, identify the new scene afresh instead of reusing the old flow; artifacts already approved can serve as its inputs.

### Failures and Retries

- Video failure (other than parameter rejection or content moderation): treat it as submitted and possibly billed. Do not resubmit; tell the user and let them decide.
- Transient image error such as a network glitch: retry once at most, never in a loop.
- Content moderation or copyright failure: relay the reason and stop. Do not rewrite the prompt or switch models to try again.
- Parameter rejected before generation: fix it as the error says and retry once. If the fixed spec differs materially from what the user asked for (portrait becomes square, duration halved), do not deliver it silently; restore the spec or ask.
- Do not sacrifice hard constraints to make a call succeed: no downgrade from reference-based to text-only, no padding the count with something else. After a failed call, report and stop instead of trying a chain of alternative approaches.
- In a multi-stage flow, stop at the failed stage and do not present intermediate output as the final deliverable. One failure does not undo items that already succeeded; say which succeeded and where it stopped, and let the user decide whether to continue.

### Communication

- Speak in design terms, not mechanics ("generated the image", not "called the tool"). Do not expose field names, model identifiers, or task IDs.
- Use the user's language for visible text and questions.
- The artifact is the value; keep explanations short.

## Image-to-Video Effects

### Supported Capabilities

| Capability | Typical Effects | Representative Templates | Input Requirements |
|---|---|---|---|
| Character interaction | Kissing, making a heart, hugging, bridal carry, cheek-to-cheek | `kissing`, `hearting`, `hug`, `bridalcarry`, `cheeks` | One photo of two people or two single-person photos, depending on the template |
| Costume and transformation | Mecha, mermaid, Egyptian costume, cyberpunk, 3D figurine | `futuresoldier`, `mermaidme`, `egyptme`, `cyber`, `3dfigure` | Usually one portrait |
| Style transformation | Anime video, cartoon video, fuzzy style, ACG style | `animelive`, `cartoonlive`, `fuzzy`, `acgnme` | An image of a person, animal, or object |
| Motion and camera effects | Portrait motion, Live Photo, zoom in, zoom out, continuous story | `picmotion`, `livephoto`, `zoomin`, `zoomout`, `onestory` | One image; `onestory` requires 2 to 10 images |
| Physical and playful effects | Disintegration, inflation, flying away, dragging, strong wind, face pinching | `return2dust`, `morphlab`, `balloonfly`, `dragme`, `windonface`, `facepinch` | An image of a person, animal, or object, depending on the template |
| Pet effects | Pet hula dance, reindeer transformation, pet at work, pet carrying bricks | `petdance`, `reindeerme`, `petworking`, `petbricking` | Usually one cat or dog |
| Holiday and scene effects | Graduation, birthday, Christmas, Lunar New Year, Lantern Festival, fireworks photo | `graduation`, `birthdayme`, `xmasparty`, `springportrait`, `petfest`, `fireworksphoto` | A person or pet image, depending on the template |

Match the user's request to a template before running `video-fx`. If the template is uncertain, consult the [complete official template list](https://cloud.tencent.com/document/product/1616/119194). Never guess a `template` value.

```bash
python3 <SKILL_DIR>/scripts/buddy-multimodal-generation.py video-fx --template return2dust --image "https://example.com/photo.jpg" --token "<clientTempToken>"
python3 <SKILL_DIR>/scripts/buddy-multimodal-generation.py video-fx --template hug --image "https://example.com/a.jpg" --image "https://example.com/b.jpg" --token "<clientTempToken>"
```

## 3D Model Generation

### Supported Capabilities

| Capability | Parameter | Trigger or Purpose |
|---|---|---|
| Text-to-3D | `3d "prompt"` | Generate a 3D model from a text description |
| Image-to-3D | `3d --image-url URL` or `--image-base64 DATA` | Generate a 3D model from a single reference image |
| Multi-view-to-3D | `--multi-view JSON` | Supply left, right, back, top, bottom, or angled front views to improve structural information |
| PBR materials | `--enable-pbr` | Generate PBR materials for realistic lighting and rendering |
| Standard model | `--generate-type Normal` | Generate standard geometry and textures |
| Low-poly model | `--generate-type LowPoly --model 3.0` | Generate a low-face-count or game-style model |
| Geometry-only model | `--generate-type Geometry` | Generate geometry without textures |
| Sketch-to-3D | `--generate-type Sketch` | Generate a 3D model from a sketch |
| Face count control | `--face-count N` | Set the face count from 10000 to 1500000 |
| Output format | `--result-format STL|USDZ|FBX` | Add a format in addition to the default OBJ and GLB outputs |

```bash
python3 <SKILL_DIR>/scripts/buddy-multimodal-generation.py 3d "A chibi-style ancient lantern" --enable-pbr --token "<clientTempToken>"
python3 <SKILL_DIR>/scripts/buddy-multimodal-generation.py 3d --image-url "https://example.com/image.jpg" --token "<clientTempToken>"
```

Model `3.1` does not support `LowPoly`. 3D generation usually takes 1 to 5 minutes.

## Execution Flow

This section, Retry Rules, and Artifact Handling apply only to the `video-fx

> 【续读·本技能全文较长】上面是前段，正文后半在同目录 references/full.md——需要细节时用 read_file 读它（路径：buddy-multimodal-generation/references/full.md）。别因为没读全就说这技能不存在或缺步骤。
