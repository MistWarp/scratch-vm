/**
 * A debug "index" module exporting VideoMotion and VideoMotionView to debug
 * VideoMotion directly.
 * @file debug.js
 */

import VideoMotion = require('./library');
import VideoMotionView = require('./view');

export = {
    VideoMotion,
    VideoMotionView
};
