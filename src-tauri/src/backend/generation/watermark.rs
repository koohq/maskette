//! The visible AI label on generated images: "Maskette AI generated" in the
//! bottom-left corner.
//!
//! The hosted APIs are asked not to add their own watermark, so this label
//! is the one that says the image is AI-generated. Only the public copy
//! under `generated/` carries it; the clean copy that later jobs attach as a
//! reference does not, so labels do not pile up across rounds.
//!
//! The text is drawn with DejaVu Sans Bold, embedded in the binary through
//! the `dejavu` crate (the fonts' own licence lets them be bundled), so the
//! result does not depend on the fonts of the machine. The old backend
//! (`app/images/watermark.py`) looked for system fonts and fell back to a
//! bitmap font.
//!
//! The old backend also tiled its name faintly across the image. That is gone
//! on purpose: the clean copies sit in the data folder and in every exported
//! project, so it protected nothing, and it marked the face and the hair
//! whose colours and shapes the image is there to show.

use std::sync::LazyLock;

use ab_glyph::{Font, FontRef, PxScale, ScaleFont, point};
use image::{Rgb, RgbImage};

pub const CORNER_TEXT: &str = "Maskette AI generated";

const CORNER_MARGIN_RATIO: f32 = 0.035;
const CORNER_MARGIN_MIN: u32 = 12;
const CORNER_FONT_RATIO: f32 = 0.028;
const CORNER_FONT_MIN_SIZE: u32 = 14;
const CORNER_TEXT_ALPHA: f32 = 238.0;
const CORNER_SHADOW_ALPHA: f32 = 170.0;
const CORNER_SHADOW_OFFSET_RATIO: f32 = 0.08;

static FONT: LazyLock<FontRef<'static>> = LazyLock::new(|| {
    FontRef::try_from_slice(dejavu::sans::bold()).expect("the embedded font parses")
});

/// Text as coverage (0..1), laid out from the top of the ascender like
/// Pillow's `draw.text`.
struct TextMask {
    width: u32,
    height: u32,
    coverage: Vec<f32>,
}

impl TextMask {
    /// `size` is the em size in pixels, like Pillow's font size.
    fn new(text: &str, size: u32) -> Self {
        let font = &*FONT;
        let em = size as f32;
        let scale = PxScale::from(em * font.height_unscaled() / font.units_per_em().unwrap_or(1.0));
        let scaled = font.as_scaled(scale);
        let mut glyphs = Vec::new();
        let mut caret = 0.0_f32;
        let mut previous = None;
        for character in text.chars() {
            let id = font.glyph_id(character);
            if let Some(previous) = previous {
                caret += scaled.kern(previous, id);
            }
            glyphs.push(id.with_scale_and_position(scale, point(caret, scaled.ascent())));
            caret += scaled.h_advance(id);
            previous = Some(id);
        }
        let width = to_pixels(caret) + 2;
        let height = to_pixels(scaled.ascent() - scaled.descent()) + 2;
        let mut coverage = vec![0.0; (width * height) as usize];
        for glyph in glyphs {
            let Some(outlined) = font.outline_glyph(glyph) else {
                continue;
            };
            let bounds = outlined.px_bounds();
            outlined.draw(|x, y, value| {
                let (px, py) = (bounds.min.x + x as f32, bounds.min.y + y as f32);
                if px >= 0.0 && py >= 0.0 {
                    let (px, py) = (px as u32, py as u32);
                    if px < width && py < height {
                        let cell = &mut coverage[(py * width + px) as usize];
                        *cell = (*cell + value).min(1.0);
                    }
                }
            });
        }
        Self {
            width,
            height,
            coverage,
        }
    }

    /// The first and last rows with ink.
    fn ink_rows(&self) -> (u32, u32) {
        let rows_with_ink: Vec<u32> = (0..self.height)
            .filter(|y| (0..self.width).any(|x| self.coverage[(y * self.width + x) as usize] > 0.0))
            .collect();
        match (rows_with_ink.first(), rows_with_ink.last()) {
            (Some(first), Some(last)) => (*first, *last + 1),
            _ => (0, self.height),
        }
    }
}

fn to_pixels(value: f32) -> u32 {
    value.ceil().max(0.0) as u32
}

fn round(value: f32) -> u32 {
    value.round().max(0.0) as u32
}

/// Blends `colour` at `alpha` (0..255) times `coverage` over a pixel.
fn blend(pixel: &mut Rgb<u8>, colour: [u8; 3], alpha: f32, coverage: f32) {
    let weight = (alpha / 255.0 * coverage).clamp(0.0, 1.0);
    if weight <= 0.0 {
        return;
    }
    for (channel, target) in pixel.0.iter_mut().zip(colour) {
        let value = f32::from(*channel) * (1.0 - weight) + f32::from(target) * weight;
        *channel = value.round().clamp(0.0, 255.0) as u8;
    }
}

/// Puts the label on an image.
pub fn apply(image: &mut RgbImage) {
    if image.width() == 0 || image.height() == 0 {
        return;
    }
    let (width, height) = image.dimensions();
    let short_side = width.min(height) as f32;
    let margin = CORNER_MARGIN_MIN.max(round(short_side * CORNER_MARGIN_RATIO));
    let font_size = CORNER_FONT_MIN_SIZE.max(round(short_side * CORNER_FONT_RATIO));
    let shadow_offset = 1.max(round(font_size as f32 * CORNER_SHADOW_OFFSET_RATIO));
    let mask = TextMask::new(CORNER_TEXT, font_size);
    let (ink_top, ink_bottom) = mask.ink_rows();
    // The ink ends `margin` above the bottom edge.
    let top = margin.max(height.saturating_sub(margin + (ink_bottom - ink_top)));
    let origin_y = i64::from(top) - i64::from(ink_top);
    let origin_x = i64::from(margin);
    for (offset, colour, alpha) in [
        (i64::from(shadow_offset), [0, 0, 0], CORNER_SHADOW_ALPHA),
        (0, [255, 255, 255], CORNER_TEXT_ALPHA),
    ] {
        for my in 0..mask.height {
            for mx in 0..mask.width {
                let coverage = mask.coverage[(my * mask.width + mx) as usize];
                if coverage <= 0.0 {
                    continue;
                }
                let (x, y) = (
                    origin_x + offset + i64::from(mx),
                    origin_y + offset + i64::from(my),
                );
                if let (Ok(x), Ok(y)) = (u32::try_from(x), u32::try_from(y))
                    && x < width
                    && y < height
                {
                    blend(image.get_pixel_mut(x, y), colour, alpha, coverage);
                }
            }
        }
    }
}

/// How far a channel may be from the label and still count as the label: a
/// picture saved as JPEG on the way comes back slightly off.
const COPY_TOLERANCE: u8 = 40;

/// Takes the label out of a picture edited from the labelled copy of `clean`,
/// so that it does not reach later jobs or get a second label on top.
///
/// Only pixels that still look like the label get the ones of `clean` back;
/// what the user painted over it stays. A picture of another size is left
/// alone: its label is somewhere else.
pub fn remove_copied(image: &mut RgbImage, clean: &RgbImage) {
    if image.dimensions() != clean.dimensions() {
        return;
    }
    let mut labelled = clean.clone();
    apply(&mut labelled);
    let distance = |a: &Rgb<u8>, b: &Rgb<u8>| {
        a.0.iter()
            .zip(b.0)
            .map(|(a, b)| a.abs_diff(b))
            .max()
            .unwrap_or(0)
    };
    for ((pixel, label), original) in image
        .pixels_mut()
        .zip(labelled.pixels())
        .zip(clean.pixels())
    {
        let to_label = distance(pixel, label);
        if label != original && to_label <= COPY_TOLERANCE && to_label < distance(pixel, original) {
            *pixel = *original;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_label_lands_in_the_corner_and_nowhere_else() {
        let mut image = RgbImage::from_pixel(800, 1100, Rgb([128, 128, 128]));
        apply(&mut image);
        let in_corner = |x: u32, y: u32| x < 400 && y >= 1000;
        let changed = |corner: bool| {
            image
                .enumerate_pixels()
                .filter(|&(x, y, pixel)| in_corner(x, y) == corner && pixel.0 != [128, 128, 128])
                .count()
        };
        // White text and its shadow at the bottom left.
        let corner = changed(true);
        assert!(corner > 500, "{corner}");
        assert!(image.pixels().any(|pixel| pixel.0[0] > 220));
        assert!(image.pixels().any(|pixel| pixel.0[0] < 60));
        // The rest of the picture is left as it was.
        assert_eq!(changed(false), 0);
    }

    #[test]
    fn a_copied_label_comes_out_and_edits_stay() {
        let clean = RgbImage::from_fn(800, 1100, |x, y| Rgb([(x / 4) as u8, (y / 5) as u8, 90]));
        let mut labelled = clean.clone();
        apply(&mut labelled);

        let mut untouched = labelled.clone();
        remove_copied(&mut untouched, &clean);
        assert!(untouched == clean);

        // An edit elsewhere, and one painted over a part of the label.
        let (eye, corner) = ((400, 500), (60, 1050));
        let red = Rgb([220, 0, 0]);
        let paint = |image: &mut RgbImage| {
            for (left, top) in [eye, corner] {
                for (x, y) in (0..40).flat_map(|x| (0..40).map(move |y| (left + x, top + y))) {
                    image.put_pixel(x, y, red);
                }
            }
        };
        let (mut edited, mut expected) = (labelled.clone(), clean.clone());
        paint(&mut edited);
        paint(&mut expected);
        remove_copied(&mut edited, &clean);
        assert!(edited == expected);

        // Edited from the pixels without a label: nothing to take out.
        let mut from_clean = expected.clone();
        remove_copied(&mut from_clean, &clean);
        assert!(from_clean == expected);

        // Another size: the label is not where this one would be.
        let mut larger = RgbImage::from_pixel(1600, 2200, Rgb([255, 255, 255]));
        let before = larger.clone();
        remove_copied(&mut larger, &clean);
        assert!(larger == before);
    }

    #[test]
    fn tiny_images_are_labelled_without_panicking() {
        for (width, height) in [(1, 1), (5, 300), (300, 5)] {
            let mut image = RgbImage::new(width, height);
            apply(&mut image);
        }
    }
}
