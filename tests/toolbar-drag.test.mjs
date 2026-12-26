import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampToolbarPosition,
  computePanelPosition,
  computeRevealPosition,
  positionFromRatio,
  ratioFromPosition,
} from '../web/toolbar-drag.js';

test('clampToolbarPosition keeps toolbar inside viewport margins', () => {
  const topLeft = clampToolbarPosition({
    left: -100,
    top: -40,
    width: 260,
    height: 40,
    viewportWidth: 1280,
    viewportHeight: 800,
    margin: 8,
    topMargin: 12,
  });
  assert.equal(topLeft.left, 8);
  assert.equal(topLeft.top, 12);

  const bottomRight = clampToolbarPosition({
    left: 2000,
    top: 2000,
    width: 260,
    height: 40,
    viewportWidth: 1280,
    viewportHeight: 800,
    margin: 8,
    topMargin: 12,
  });
  assert.equal(bottomRight.left, 1280 - 260 - 8);
  assert.equal(bottomRight.top, 800 - 40 - 8);
});

test('ratioFromPosition and positionFromRatio round-trip and adapt across viewport resizes', () => {
  const clamped = clampToolbarPosition({
    left: 1012,
    top: 752,
    width: 260,
    height: 40,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  const ratio = ratioFromPosition(clamped);
  assert.equal(ratio.rx, 1);
  assert.equal(ratio.ry, 1);

  const resized = positionFromRatio({
    rx: ratio.rx,
    ry: ratio.ry,
    width: 260,
    height: 40,
    viewportWidth: 800,
    viewportHeight: 600,
  });
  assert.equal(resized.left, 800 - 260 - 8);
  assert.equal(resized.top, 600 - 40 - 8);
});

test('computeRevealPosition tracks toolbar horizontally and stays inside viewport', () => {
  const nearTop = computeRevealPosition({
    toolbarLeft: 900,
    toolbarTop: 12,
    toolbarWidth: 260,
    toolbarHeight: 40,
    revealWidth: 56,
    revealHeight: 12,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(nearTop.centerX, 1030);
  assert.equal(nearTop.top, 6);

  const nearBottom = computeRevealPosition({
    toolbarLeft: 100,
    toolbarTop: 720,
    toolbarWidth: 260,
    toolbarHeight: 40,
    revealWidth: 56,
    revealHeight: 12,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(nearBottom.centerX, 230);
  assert.equal(nearBottom.top, 734);
});

test('computePanelPosition places panel below near top and flips above near bottom', () => {
  const below = computePanelPosition({
    toolbarRect: { left: 10, top: 12, right: 270, bottom: 52, width: 260, height: 40 },
    panelWidth: 368,
    panelHeight: 240,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(below.placement, 'below');
  assert.equal(below.left, 12);
  assert.equal(below.top, 60);
  assert.equal(below.bottom, null);

  const above = computePanelPosition({
    toolbarRect: { left: 980, top: 740, right: 1240, bottom: 780, width: 260, height: 40 },
    panelWidth: 368,
    panelHeight: 280,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(above.placement, 'above');
  assert.equal(above.left, 1280 - 368 - 12);
  assert.equal(above.top, null);
  assert.equal(above.bottom, 800 - 740 + 8);
  assert.ok(above.maxHeight >= 700);
});
