// @vitest-environment jsdom
/**
 * Adding a picture is made easier in three ways, and two of them are buttons
 * on the picture step: the pose buttons (so a child never spells "waving") and
 * "📷 Photo of my drawing" (the phone's camera, or the laptop's webcam).
 *
 * The helpers draw into a plain container and call back, so they are driven
 * here on their own: no dialog, no My stuff package.
 */
import { describe, it, expect, vi } from 'vitest';
import { POSES } from '../../src/packages/mychars/prompt.js';
import {
  renderPoseButtons,
  renderPhotoButton,
  isPhoneDevice,
  PHOTO_LABEL,
} from '../../src/packages/mychars/addHelpers.js';

/** A fresh container for one helper. */
function container() {
  const box = document.createElement('div');
  document.body.append(box);
  return box;
}

/** Every button in a container. */
function buttons(box) {
  return [...box.querySelectorAll('button')];
}

/** The pose button for one pose name. */
function poseButton(box, pose) {
  return buttons(box).find((button) => button.dataset.pose === pose);
}

/** A window that answers the coarseness and size questions given to it. */
function fakeWindow({ coarse = false, small = false } = {}) {
  return {
    matchMedia: (query) => ({
      matches: query === '(pointer: coarse)' ? coarse : query === '(max-width: 700px), (max-height: 500px)' ? small : false,
    }),
  };
}

describe('renderPoseButtons', () => {
  it('pose buttons fill the pose name', () => {
    const box = container();
    const picked = [];
    renderPoseButtons(box, { onPick: (name) => picked.push(name) });

    // One button for every pose worth asking for, worded as a child reads it.
    expect(buttons(box)).toHaveLength(POSES.length);
    expect(POSES.map((pose) => poseButton(box, pose).textContent)).toEqual(
      POSES.map((pose) => pose.charAt(0).toUpperCase() + pose.slice(1)),
    );

    poseButton(box, 'waving').click();
    poseButton(box, 'running').click();
    expect(picked).toEqual(['waving', 'running']);
  });

  it('a pose already used is disabled', () => {
    const box = container();
    const picked = [];
    // The cast rules compare names ignoring case and spaces, so "Waving " is
    // the pose the character already has.
    renderPoseButtons(box, { onPick: (name) => picked.push(name), taken: ['Waving ', 'running'] });

    expect(poseButton(box, 'waving').disabled).toBe(true);
    expect(poseButton(box, 'running').disabled).toBe(true);
    expect(poseButton(box, 'jumping').disabled).toBe(false);

    poseButton(box, 'waving').click();
    poseButton(box, 'running').click();
    expect(picked).toEqual([]);

    poseButton(box, 'jumping').click();
    expect(picked).toEqual(['jumping']);
  });
});

describe('renderPhotoButton', () => {
  it('phone photo button uses capture=environment', () => {
    const box = container();
    const onFile = vi.fn();
    const openWebcam = vi.fn();
    renderPhotoButton(box, { onFile, isPhone: true, openWebcam });

    const button = buttons(box).find((b) => b.textContent === PHOTO_LABEL);
    expect(button).toBeTruthy();

    // One press opens the phone's own camera app, the back one.
    const input = box.querySelector('input[type="file"]');
    expect(input).toBeTruthy();
    expect(input.accept).toBe('image/*');
    expect(input.getAttribute('capture')).toBe('environment');
    expect(input.hidden).toBe(true);

    const openPicker = vi.spyOn(input, 'click').mockImplementation(() => {});
    button.click();
    expect(openPicker).toHaveBeenCalledTimes(1);
    expect(openWebcam).not.toHaveBeenCalled();
  });

  it('the phone picture picked reaches onFile', () => {
    const box = container();
    const onFile = vi.fn();
    renderPhotoButton(box, { onFile, isPhone: true });
    const input = box.querySelector('input[type="file"]');

    const file = new File([new Uint8Array([1, 2, 3])], 'drawing.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));

    expect(onFile).toHaveBeenCalledWith(file);
    // Cleared, so the same picture can be picked again after it was refused.
    expect(input.value).toBe('');
  });

  it('laptop photo button opens the webcam', () => {
    const box = container();
    const onFile = vi.fn();
    const openWebcam = vi.fn();
    renderPhotoButton(box, { onFile, isPhone: false, openWebcam });

    // A laptop shows the webcam dialog of src/packages/images, which previews
    // the picture and lets the child take it again.
    expect(box.querySelector('input[type="file"]')).toBeNull();
    buttons(box).find((b) => b.textContent === PHOTO_LABEL).click();
    expect(openWebcam).toHaveBeenCalledTimes(1);
    expect(onFile).not.toHaveBeenCalled();
  });

  it('a laptop with no webcam still gets the file picker', () => {
    const box = container();
    renderPhotoButton(box, { isPhone: false });
    const input = box.querySelector('input[type="file"]');
    expect(input).toBeTruthy();
    // No capture: a computer has no camera app to open.
    expect(input.getAttribute('capture')).toBeNull();
  });
});

describe('isPhoneDevice', () => {
  it('is true only for a finger on a small screen', () => {
    expect(isPhoneDevice(fakeWindow({ coarse: true, small: true }))).toBe(true);
    // A touch laptop has the finger but not the small screen.
    expect(isPhoneDevice(fakeWindow({ coarse: true, small: false }))).toBe(false);
    // A small window on a mouse computer is not a phone.
    expect(isPhoneDevice(fakeWindow({ coarse: false, small: true }))).toBe(false);
    expect(isPhoneDevice(fakeWindow())).toBe(false);
  });

  it('a window without matchMedia is not a phone', () => {
    expect(isPhoneDevice(null)).toBe(false);
    expect(isPhoneDevice({})).toBe(false);
    expect(isPhoneDevice({ matchMedia: () => { throw new Error('no'); } })).toBe(false);
  });
});
