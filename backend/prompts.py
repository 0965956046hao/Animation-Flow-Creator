"""Registry toàn bộ prompt LLM/ảnh của chương trình (Gemini + ChatGPT web).

QUY ƯỚC BẮT BUỘC — khi dev phát sinh prompt mới ở bất kỳ đâu:
  1. Thêm 1 entry vào PROMPT_DEFS dưới đây (key snake_case duy nhất).
  2. Mọi chỗ build prompt PHẢI gọi prompts.render(key, {...}) — không hardcode
     string prompt trong main.py nữa.
  3. Xong 2 bước trên thì API GET /api/prompts + tab Prompt ở trang Cấu hình
     TỰ HIỆN prompt mới, không cần sửa thêm chỗ nào khác.

- Template dùng string.Template với biến $ten_bien (tránh xung đột với dấu {}
  của JSON schema trong prompt).
- Giá trị đang dùng = bản override trong SQLite (bảng prompts) nếu có,
  ngược lại = template mặc định dưới đây.
- PUT /api/prompts/{key} từ chối key chưa đăng ký ở đây (400) để ép tuân thủ
  quy ước trên.
"""

from string import Template as _Template

# key -> {title, group, description, variables, template}
# group: "rewrite" (Viết lại) | "analyze" (Phân tích) | "image" (Gen ảnh)
PROMPT_DEFS = {
    # ---------------- VIẾT LẠI ----------------
    "rewrite_base": {
        "title": "Viết lại — khung chính",
        "group": "rewrite",
        "description": "Khung viết lại từng chunk. Phần đổi tên phim (movie) được nối thêm ở $movie_block.",
        "variables": ["lang_label", "tone_label", "movie_block"],
        "template": (
            "Bạn là biên kịch chuyên viết lại kịch bản video.\n"
            "Viết lại đoạn văn sau bằng $lang_label, $tone_label.\n"
            "YÊU CẦU BẮT BUỘC:\n"
            "- Giữ đúng 100% nội dung, sự kiện, số liệu, tình tiết và thứ tự của bản gốc.\n"
            "- Chỉ thay đổi câu từ, cấu trúc câu, cách diễn đạt để văn bản KHÁC bản gốc nhưng cùng nghĩa.\n"
            "- Độ dài tương đương bản gốc (chênh lệch tối đa ±20%).\n"
            "- Không thêm ý mới, không bớt ý, không bình luận ngoài lề.\n"
            "- Chỉ trả về nội dung viết lại, không giải thích, không bọc trong quote.\n"
            "$movie_block"
        ),
    },
    "rewrite_movie_addon": {
        "title": "Viết lại — khối đổi tên phim",
        "group": "rewrite",
        "description": "Chỉ dùng ở chế độ Phim: ép đổi tên nhân vật/địa danh nhất quán theo bảng mapping.",
        "variables": ["characters_json", "places_json"],
        "template": (
            "\nĐây là nội dung PHIM — đổi tên để tránh trùng lặp, dùng NHẤT QUÁN toàn bộ đoạn:\n"
            "- Nhân vật: $characters_json\n"
            "- Địa danh/địa điểm: $places_json\n"
            "- Mọi tên cũ xuất hiện đều phải thay bằng tên mới tương ứng, không để sót, "
            "không tự sáng tạo thêm tên ngoài bảng.\n"
        ),
    },
    "mapping_extract": {
        "title": "Lập bảng đổi tên phim",
        "group": "rewrite",
        "description": "Đọc mẫu đầu video, liệt kê nhân vật + địa danh và đặt tên thay thế (trả JSON).",
        "variables": ["lang_label", "sample"],
        "template": (
            "Bạn là biên kịch. Đọc đoạn tóm tắt nội dung phim sau, liệt kê TẤT CẢ tên nhân vật "
            "và địa danh/địa điểm quan trọng, rồi đặt tên thay thế bằng "
            "$lang_label (hợp văn hoá, dễ nhớ, các tên khác nhau rõ ràng, tối đa 12 tên mỗi loại).\n"
            "Chỉ trả về JSON thuần, không giải thích, không bọc markdown, đúng format:\n"
            '{"characters": {"Tên cũ": "Tên mới"}, "places": {"Địa danh cũ": "Địa danh mới"}}\n'
            "Nếu không phải nội dung phim hoặc không có tên nào, trả về "
            '{"characters": {}, "places": {}}.\n\nĐOẠN PHIM:\n$sample'
        ),
    },
    # ---------------- PHÂN TÍCH ----------------
    "entity_extract": {
        "title": "Trích xuất nhân vật / địa điểm / vật thể",
        "group": "analyze",
        "description": "Chạy cho từng chunk kịch bản rồi gộp. $chunk là đoạn kịch bản cần trích xuất.",
        "variables": ["chunk"],
        "template": (
            "Bạn là chuyên gia phân tích kịch bản phim.\n"
            "Đọc đoạn kịch bản sau, trích xuất TẤT CẢ đối tượng xuất hiện. "
            "Trả về JSON thuần (không giải thích, không bọc markdown) đúng schema:\n"
            '{"narrator": {"title": "danh xưng (VD: người kể chuyện / tôi)", "description": "vai trò, giọng kể"},\n'
            ' "characters": [{"name": "tên nhân vật", "title": "danh xưng nếu có", '
            '"gender": "nam / nữ / không rõ (suy từ cách xưng hô: anh/chị/ông/bà/cô/chú...)", '
            '"age": "tuổi hoặc độ tuổi: trẻ em / thanh niên / trung niên / cao tuổi, kèm số tuổi nếu có; không rõ nếu không có manh mối", '
            '"appearance": "chỉ mô tả ngoại hình, quần áo và phụ kiện", "personality": "", "description": ""}],\n'
            ' "places": [{"name": "tên địa điểm", "description": "mô tả"}],\n'
            ' "objects": [{"name": "tên vật thể quan trọng với cốt truyện", "description": "mô tả, công dụng"}]}\n'
            "RULE CHO NHÂN VẬT (characters): name chỉ dùng để nhận diện nhân vật. "
            "Gộp toàn bộ mô tả vào appearance, CHỈ gồm đặc điểm nhìn thấy. "
            "appearance BẮT BUỘC đủ 8 mảng, mỗi mảng 1 cụm hoàn chỉnh: "
            "(1) khuôn mặt; (2) tóc/kiểu tóc/màu tóc; (3) màu da; (4) chiều cao; "
            "(5) vóc dáng; (6) quần áo/trang phục (kiểu dáng + màu sắc); (7) giày dép; (8) phụ kiện. "
            "Mảng nào kịch bản CÓ thì ghi chi tiết; mảng nào KHÔNG có thì ghi 'không rõ' — "
            "không được bỏ mảng, không được dồn cả người thành 1 mẩu ngắn "
            "(VD chỉ ghi 'có sợi tóc dính ngang môi' là SAI — phải đủ 8 mảng). "
            "Chỉ dùng chi tiết có trong kịch bản, không suy đoán từ tên/nghề/vai trò; "
            "không đưa tính cách, tiểu sử, nghề nghiệp, vai trò, quan hệ, hành động, "
            "cảm xúc hoặc tình tiết câu chuyện vào mô tả nhân vật. "
            "title chỉ ghi danh xưng ngắn trong kịch bản để hỗ trợ thiết kế ngoại hình ở bước sau. "
            "gender và age suy từ xưng hô, cách gọi, vai trò gia đình/xã hội trong kịch bản "
            "(VD: 'mẹ', 'chị', 'ông', 'thằng bé'...); không có manh mối mới ghi 'không rõ'. "
            "personality và description của characters luôn là chuỗi rỗng; "
            "nếu toàn bộ 8 mảng đều không rõ thì appearance để rỗng để bước sau tự thiết kế "
            "sau khi đã gom đủ nhân vật của toàn bộ kịch bản.\n"
            "RULE: nếu người kể xưng ngôi thứ nhất (tôi/tao/mình/tớ) thì điền narrator, "
            "không thì narrator=null. Thiếu thông tin thì để chuỗi rỗng, không bịa.\n\nĐOẠN KỊCH BẢN:\n$chunk"
        ),
    },
    "scene_group": {
        "title": "Gộp voice thành phân cảnh",
        "group": "analyze",
        "description": "Gemini chỉ gộp số thứ tự voice; thoại ghép server-side nên nguyên văn 100%. $voices là danh sách [id] text.",
        "variables": ["voices"],
        "template": (
            "Bạn là đạo diễn phân cảnh phim.\n"
            "Dưới đây là các ĐOẠN VOICE đã đánh số thứ tự của một phần kịch bản (mỗi đoạn ~100 ký tự, ~7-8 giây đọc).\n"
            "Hãy gộp các đoạn voice LIÊN TIẾP thành các PHÂN CẢNH, mỗi cảnh gồm 1-4 đoạn voice "
            "(tương đương khoảng 10-20 giây, MỘT khung hình duy nhất).\n"
            "Trả về JSON thuần là MẢNG (không giải thích, không bọc markdown), mỗi phần tử đúng schema:\n"
            '{"voice_ids": [số thứ tự các đoạn voice thuộc cảnh này, VD: [5, 6, 7]],\n'
            ' "summary": "tóm tắt 1 câu chuyện gì xảy ra",\n'
            ' "entities": ["tên TẤT CẢ đối tượng xuất hiện hoặc được nhắc trong cảnh — gồm nhân vật '
            '(kể cả người kể chuyện khi xưng tôi/mình), địa điểm, vật thể"],\n'
            ' "interaction": "ai làm gì, tương tác với ai/cái gì, hành động và cảm xúc rõ ràng",\n'
            ' "layout": "cách bố trí các đối tượng trong MỘT khung hình: vị trí trái/phải/giữa, trước/sau, '
            'gần/xa, hướng nhìn của nhân vật — 1-2 câu, chỉ dùng tên đã liệt kê ở entities",\n'
            ' "visual_vi": "mô tả đầy đủ khung hình bằng tiếng Việt: bối cảnh, nhân vật (ngoại hình, trang phục), '
            'vật thể, ánh sáng, màu sắc, góc máy — đủ chi tiết để họa sĩ vẽ lại",\n'
            ' "image_prompt": "same frame description in English, single paragraph, comma-separated visual tags, '
            'no dialogue text, optimized for text-to-image (Midjourney/Stable Diffusion)"}\n'
            "RULE: mọi đoạn voice đều phải thuộc đúng 1 cảnh, không bỏ sót, không dùng 1 đoạn cho 2 cảnh, "
            "chỉ gộp các số LIÊN TIẾP. layout chỉ sắp xếp các tên đã có trong entities của cảnh.\n"
            "\nCÁC ĐOẠN VOICE:\n$voices"
        ),
    },
    "appearance_design": {
        "title": "Thiết kế / bổ sung ngoại hình",
        "group": "analyze",
        "description": "Sáng tạo NV chưa có ngoại hình + bổ sung NV mô tả cụt (giữ chi tiết gốc). $briefs là yêu cầu từng id. $retry_note dùng khi gọi lại sau lỗi.",
        "variables": ["ids", "briefs", "roster", "retry_note"],
        "template": (
            "Bạn thiết kế ngoại hình nhân vật để tạo hình ảnh. Dưới đây là TOÀN BỘ dàn nhân vật.\n"
            "YÊU CẦU TỪNG ID (làm đúng theo từng dòng):\n$briefs\n"
            "Chi tiết gốc trong brief (nếu có) là thông tin thật từ kịch bản — BẮT BUỘC giữ nguyên, "
            "giữ đúng GIỚI TÍNH và ĐỘ TUỔI trong brief/dàn nhân vật, "
            "chỉ bổ sung các mảng còn thiếu; đây là ngoại hình sáng tạo cho phần còn thiếu, "
            "không phải thông tin có thật được trích từ kịch bản. "
            "Mỗi mô tả HOÀN CHỈNH 120-200 ký tự bằng tiếng Việt, đủ 8 mảng: khuôn mặt, "
            "tóc/kiểu tóc/màu tóc, màu da, chiều cao, vóc dáng, quần áo (kiểu dáng và màu sắc), "
            "giày dép, phụ kiện — không để mảng 'không rõ' nào trong kết quả. "
            "Không kể tính cách, tiểu sử, vai trò, quan hệ, hành động hoặc tình tiết truyện. "
            "Phân biệt mỗi nhân vật được thiết kế với TẤT CẢ nhân vật khác (kể cả đã có ngoại hình) "
            "bằng ít nhất 3 nét nhận diện khác nhau như kiểu tóc, dáng người, màu/kiểu trang phục, "
            "phụ kiện. Không dùng chung một mẫu mô tả hoặc chỉ đổi tên. "
            "Giữ nguyên mọi ngoại hình đã có, không trả lại các nhân vật đó.\n"
            'Trả JSON thuần: {"characters": [{"id": 0, "appearance": "mô tả ngoại hình"}]}. '
            "Mỗi id yêu cầu xuất hiện đúng một lần, appearance không được rỗng.\n"
            "ID CẦN THIẾT KẾ: $ids\n"
            "DÀN NHÂN VẬT: $roster$retry_note"
        ),
    },
    # ---------------- GEN ẢNH ----------------
    "img_character": {
        "title": "Gen nhân vật (không nền)",
        "group": "image",
        "description": "$fields là các dòng Danh xưng/Ngoại hình/Tính cách/Mô tả (có thể rỗng).",
        "variables": ["name", "fields", "style_line", "aspect", "extra_block"],
        "template": (
            "Character design sheet, single full-body character, isolated on a completely plain "
            "solid white background, no scenery, no environment, no props, no shadows, high quality.\n"
            "Character name: $name.\n"
            "$fields"
            "$style_line\n"
            "Aspect ratio $aspect.\n"
            "Keep face consistent, front view, waist-up portrait + full body.\n"
            "$extra_block\n"
            "No text, no watermark, no dialogue."
        ),
    },
    "img_character_ref": {
        "title": "Gen nhân vật (giữ phong cách ảnh mẫu)",
        "group": "image",
        "description": "Ảnh đính kèm chỉ định phong cách render, không định nghĩa nhân vật. $target_block là mô tả NV mục tiêu.",
        "variables": ["target_block", "aspect", "extra_block"],
        "template": (
            "Create ONE NEW image of the TARGET CHARACTER described below, using the attached "
            "image as a STYLE REFERENCE ONLY. Render the target as if created by the same visual "
            "production process as the reference, rather than recreating the reference subject.\n"
            "TRANSFER THE VISUAL STYLE PRECISELY: study the reference's medium, 2D/3D rendering "
            "approach, linework thickness and edge softness, shape language, level of detail, "
            "surface texture, shading technique, light softness, contrast and color grading. "
            "Apply these specific visual traits to the new character; a generic label such as "
            "anime, realistic or 3D is not sufficient.\n"
            "DO NOT TRANSFER THE SUBJECT: the reference does not define the target's face, "
            "hairstyle, hair color, skin tone, age, height, body build, clothing or accessories. "
            "Use the TARGET CHARACTER description for those attributes, including when they "
            "differ from the reference. Preserve the reference's color treatment, not its literal "
            "skin or clothing colors when the target description specifies different colors.\n"
            "BACKGROUND: completely plain solid white background — no scenery, no environment, "
            "no props, no shadows, no gradient. The character must be isolated and easy to cut out.\n"
            "COMPOSITION: make a fresh composition that clearly presents the target character "
            "in one single view on the plain white background. Choose framing suited to the target "
            "unless the brief requests otherwise. Do not automatically copy the reference's "
            "pose, camera angle or layout. No character-sheet grid or multiple views.\n"
            "OUTPUT: one image, aspect ratio $aspect. Do not return the original image, "
            "a near-duplicate of it, or just a recolored version of the reference character. "
            "Do not add captions, labels, dialogue or watermarks.\n"
            "PRIORITY FOR SUBJECT AND COMPOSITION: ADDITIONAL REQUIREMENTS override only the "
            "target attributes they explicitly change; otherwise follow the TARGET CHARACTER. "
            "The reference governs visual style only, never overrides the target's appearance. "
            "Even with no additional requirements, create the described target in the reference style.\n"
            "$target_block\n"
            "$extra_block\n"
            "Before producing the image, check TWO things separately: the character's visible "
            "features and outfit match the target brief, while the rendering matches the "
            "reference's specific visual style. Correct any copied reference-subject features "
            "that conflict with the target, and any drift to a generic rendering style. "
            "Return the image, not a written description."
        ),
    },
    "img_background": {
        "title": "Gen bối cảnh (không người)",
        "group": "image",
        "description": "$components_block liệt kê ảnh thành phần ghép vào cảnh (rỗng khi không nối ref).",
        "variables": ["name", "fields", "style_line", "aspect", "components_block", "extra_block"],
        "template": (
            "Wide environmental establishing shot of a location, no people, no characters, "
            "no animals, high quality.\n"
            "Location: $name.\n"
            "$fields"
            "$style_line\n"
            "Aspect ratio $aspect.\n"
            "Empty scene only, no text, no watermark, no dialogue.\n"
            "$components_block"
            "$extra_block"
        ),
    },
    "img_background_ref": {
        "title": "Gen bối cảnh (giữ phong cách ảnh mẫu)",
        "group": "image",
        "description": "Ảnh đầu = chuẩn phong cách, các ảnh sau = thành phần ghép vào cảnh.",
        "variables": ["target_block", "aspect", "image_map", "components_block", "extra_block"],
        "template": (
            "Create ONE NEW image of the TARGET LOCATION described below, using the attached "
            "image as a STYLE REFERENCE ONLY. Render the location as if captured by the same "
            "visual production process as the reference, rather than recreating the reference scene.\n"
            "TRANSFER THE VISUAL STYLE PRECISELY: study the reference's medium, rendering approach, "
            "texture, shading technique, light softness, contrast and color grading. Apply these "
            "specific visual traits to the new location.\n"
            "DO NOT TRANSFER THE SUBJECT: the reference does not define this location's layout, "
            "architecture, vegetation, weather or time of day. Use the TARGET LOCATION description "
            "for those attributes. No people, no characters, no animals.\n"
            "$image_map"
            "$components_block\n"
            "OUTPUT: one wide environmental establishing shot, aspect ratio $aspect. "
            "Do not return the original image or a near-duplicate of it. "
            "Do not add captions, labels, dialogue or watermarks.\n"
            "$target_block\n"
            "$extra_block\n"
            "Return the image, not a written description."
        ),
    },
    "img_object": {
        "title": "Gen vật phẩm (không nền)",
        "group": "image",
        "description": "Một vật duy nhất, dễ tách nền.",
        "variables": ["name", "fields", "style_line", "aspect", "extra_block"],
        "template": (
            "Single object, centered, isolated on a completely plain solid white background, "
            "no scenery, no environment, product-shot style, high quality.\n"
            "Object: $name.\n"
            "$fields"
            "$style_line\n"
            "Aspect ratio $aspect.\n"
            "No people, no hands, no text, no watermark.\n"
            "$extra_block"
        ),
    },
    "img_object_ref": {
        "title": "Gen vật phẩm (giữ phong cách ảnh mẫu)",
        "group": "image",
        "description": "Ảnh đính kèm chỉ định phong cách render, không định nghĩa vật thể.",
        "variables": ["target_block", "aspect", "extra_block"],
        "template": (
            "Create ONE NEW image of the TARGET OBJECT described below, using the attached "
            "image as a STYLE REFERENCE ONLY. Render the object with the same visual production "
            "process as the reference, rather than recreating the reference subject.\n"
            "TRANSFER THE VISUAL STYLE PRECISELY: study the reference's medium, rendering approach, "
            "linework, texture, shading technique, light softness, contrast and color grading. "
            "Apply these specific visual traits to the new object.\n"
            "DO NOT TRANSFER THE SUBJECT: the reference does not define this object's shape, "
            "material, colors, size or details. Use the TARGET OBJECT description for those.\n"
            "BACKGROUND: completely plain solid white background — no scenery, no environment, "
            "no props besides the object itself, no shadows. The object must be isolated and "
            "easy to cut out. No people, no hands holding it.\n"
            "OUTPUT: one image, aspect ratio $aspect. Do not return the original image or a "
            "near-duplicate of it. Do not add captions, labels, dialogue or watermarks.\n"
            "$target_block\n"
            "$extra_block\n"
            "Return the image, not a written description."
        ),
    },
    "img_scene": {
        "title": "Gen phân cảnh (1 khung hình)",
        "group": "image",
        "description": "Dựng 1 khung hình từ phân cảnh đã phân tích: ngữ cảnh + cast + bố cục + thoại (mood).",
        "variables": ["scene_idx", "context_block", "cast_block", "layout_line",
                      "dialogue_block", "custom_block", "style_line",
                      "refs_block", "aspect", "extra_block"],
        "template": (
            "Cinematic film still — ONE single frame for SCENE $scene_idx, high quality.\n"
            "$context_block"
            "$cast_block"
            "$layout_line\n"
            "$dialogue_block"
            "$custom_block"
            "$style_line\n"
            "$refs_block\n"
            "Aspect ratio $aspect.\n"
            "No text, no subtitles, no speech bubbles, no watermark.\n"
            "$extra_block\n"
            "Return the image, not a written description."
        ),
    },
    "chatgpt_wrap": {
        "title": "Wrap prompt gửi ChatGPT web",
        "group": "image",
        "description": "Bọc prompt gen (style thường) trước khi paste sang ChatGPT. Không dùng khi style=giữ ảnh mẫu.",
        "variables": ["ratio_hint", "ref_instruction", "base"],
        "template": (
            "Generate an image with this exact brief "
            "(aspect ratio $ratio_hint). $ref_instruction\n\n$base"
        ),
    },
}

GROUP_TITLES = {
    "rewrite": "VIẾT LẠI KỊCH BẢN",
    "analyze": "PHÂN TÍCH KỊCH BẢN",
    "image": "GEN ẢNH (STUDIO)",
}


def _db():
    try:
        from backend import db as _d
    except ImportError:
        import db as _d
    return _d


def get_default(key: str) -> str:
    return PROMPT_DEFS[key]["template"]


def get_template(key: str) -> str:
    """Template đang có hiệu lực: override trong DB, fallback mặc định."""
    if key not in PROMPT_DEFS:
        raise KeyError(f"prompt chưa đăng ký: {key}")
    try:
        ov = _db().prompt_override_get(key)
        if ov:
            return ov
    except Exception:
        pass
    return PROMPT_DEFS[key]["template"]


def render(key: str, values: dict) -> str:
    """Render prompt: biến thiếu tự thành chuỗi rỗng (không crash khi user bỏ biến)."""
    spec = PROMPT_DEFS[key]
    full = {v: "" for v in spec["variables"]}
    full.update({k: ("" if v is None else str(v)) for k, v in (values or {}).items()})
    return _Template(get_template(key)).safe_substitute(full)


def validate(key: str, template: str):
    """Kiểm tra template mới trước khi lưu: đúng key, không rỗng, cú pháp $ hợp lệ."""
    if key not in PROMPT_DEFS:
        raise KeyError(
            f"prompt '{key}' chưa đăng ký trong backend/prompts.py PROMPT_DEFS. "
            "Hãy bổ sung entry mới theo quy ước ở đầu file rồi mới lưu."
        )
    if not (template or "").strip():
        raise ValueError("Template rỗng — hãy nhập nội dung hoặc bấm reset về mặc định.")
    _Template(template)  # dựng Template để phát hiện lỗi sớm
    # dry-run với giá trị giả để bắt $ sai cú pháp (vd "$" đứng một mình)
    dummy = {v: "x" for v in PROMPT_DEFS[key]["variables"]}
    try:
        _Template(template).substitute(dummy)
    except ValueError as e:
        raise ValueError(f"Cú pháp biến $ lỗi: {e}")
    except KeyError:
        pass  # thiếu biến trong dry-run không sao — runtime tự điền rỗng
    return True


def describe_all() -> list:
    """Toàn bộ registry kèm override + trạng thái tùy chỉnh (cho API + UI)."""
    d = _db()
    try:
        overrides = d.prompt_overrides_all()
    except Exception:
        overrides = {}
    out = []
    for key, spec in PROMPT_DEFS.items():
        ov = overrides.get(key)
        out.append({
            "key": key,
            "title": spec["title"],
            "group": spec["group"],
            "description": spec.get("description", ""),
            "variables": spec["variables"],
            "default": spec["template"],
            "template": ov if ov else spec["template"],
            "is_custom": bool(ov),
            "updated": (overrides.get(key + "__updated") or ""),
        })
    return out
