import { PoseTracker } from "./pose-tracker.js";

const [exerciseResponse, historyResponse, goalsResponse] = await Promise.all([
  fetch("/data/exercises.json"),
  fetch("/data/workout_history.json"),
  fetch("/data/workout_goals.json"),
]);
for (const response of [exerciseResponse, historyResponse, goalsResponse]) {
  if (!response.ok) throw new Error(`Could not load workout data: ${response.url} (${response.status})`);
}
const exerciseData = await exerciseResponse.json();
const seedHistory = await historyResponse.json();
const seedGoals = await goalsResponse.json();

const $ = (selector) => document.querySelector(selector);
const repCount = $("#repCount");
const angleValue = $("#angleValue");
const stageValue = $("#stageValue");
const stageHint = $("#stageHint");
const exerciseName = $("#exerciseName");
const exerciseSelect = $("#exerciseSelect");
const cameraSelect = $("#cameraSelect");
const resetButton = $("#resetButton");
const cameraState = $("#cameraState");
const cameraFeed = $("#cameraFeed");
const cameraPlaceholder = $("#cameraPlaceholder");
const poseOverlay = $("#poseOverlay");
const overlayContext = poseOverlay.getContext("2d");
const toast = $("#toast");
const fpsMetric = $("#fpsMetric");

const EXERCISES = Object.entries(exerciseData.exercises).map(([id, config]) => ({
  id,
  name: config.name_en,
  keypoints: config.keypoints,
  downAngle: Number(config.down_angle),
  upAngle: Number(config.up_angle),
  direction: config.angle_direction || (config.up_angle < config.down_angle ? "decreasing" : "increasing"),
  isLegExercise: config.is_leg_exercise === true,
  anglePoint: config.angle_point,
}));

const CONNECTIONS = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12],
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
];

const DEFAULT_GOALS = {
  squat: 20, pushup: 30, situp: 30, bicep_curl: 15, lateral_raise: 15,
  overhead_press: 15, leg_raise: 15, knee_raise: 15, knee_press: 15, crunch: 15, pullup: 10,
};

function readStorage(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch (error) {
    console.error(`Could not read ${key} from local storage:`, error);
    return fallback;
  }
}

const savedSettings = readStorage("aurex-settings", {});
let settings = {
  quality: ["lite", "full", "heavy"].includes(savedSettings.quality) ? savedSettings.quality : "full",
  delegate: savedSettings.delegate === "GPU" ? "GPU" : "CPU",
  mirror: savedSettings.mirror !== false,
  portrait: savedSettings.portrait === true,
  skeleton: savedSettings.skeleton !== false,
  sound: savedSettings.sound === true,
  cameraId: savedSettings.cameraId || "",
};
const customExerciseData = readStorage("aurex-custom-exercises", []);
const MIRROR_KEYPOINT = { 5: 6, 6: 5, 7: 8, 8: 7, 9: 10, 10: 9, 11: 12, 12: 11, 13: 14, 14: 13, 15: 16, 16: 15 };
const LEGACY_CUSTOM_JOINTS = {
  "23,25,27": [11, 13, 15],
  "11,13,15": [5, 7, 9],
  "11,23,25": [5, 11, 13],
  "23,11,13": [11, 5, 7],
};
function normalizeCustomExercise(exercise) {
  if (!exercise || typeof exercise.id !== "string" || typeof exercise.name !== "string") return null;
  const savedLeft = exercise.keypoints?.left || exercise.joint;
  const left = LEGACY_CUSTOM_JOINTS[savedLeft?.join(",")] || savedLeft;
  const right = exercise.keypoints?.right || left?.map((index) => MIRROR_KEYPOINT[index] ?? index);
  if (!Array.isArray(left) || left.length !== 3 || !Array.isArray(right) || right.length !== 3) return null;

  const downAngle = Number.isFinite(Number(exercise.downAngle))
    ? Number(exercise.downAngle)
    : exercise.target === "below" ? Number(exercise.start) : Number(exercise.threshold);
  const upAngle = Number.isFinite(Number(exercise.upAngle))
    ? Number(exercise.upAngle)
    : exercise.target === "below" ? Number(exercise.threshold) : Number(exercise.start);
  if (!Number.isFinite(downAngle) || !Number.isFinite(upAngle) || downAngle === upAngle) return null;
  return {
    id: exercise.id,
    name: exercise.name,
    keypoints: { left, right },
    downAngle,
    upAngle,
    direction: exercise.direction || (upAngle < downAngle ? "decreasing" : "increasing"),
    isLegExercise: exercise.isLegExercise === true,
    custom: true,
  };
}
const customExercises = Array.isArray(customExerciseData)
  ? customExerciseData.map(normalizeCustomExercise).filter(Boolean)
  : [];
EXERCISES.push(...customExercises);
const savedGoals = readStorage("aurex-daily-goals", {});
let goals = { ...DEFAULT_GOALS, ...savedGoals };
const savedWeeklyGoal = localStorage.getItem("aurex-weekly-goal");
let weeklyGoal = Number(savedWeeklyGoal || 5);
let records = readStorage("aurex-workout-records", []);
if (!Array.isArray(records)) records = [];

function importSeedData() {
  if (localStorage.getItem("aurex-seed-import-v1") === "complete") return;
  const exerciseIds = new Set(EXERCISES.map((exercise) => exercise.id));
  const imported = [];
  for (const [date, counts] of Object.entries(seedHistory.daily_records || {})) {
    const dailyCounts = {};
    for (const [storedId, value] of Object.entries(counts)) {
      const id = storedId.replace(/^(left|right)_/, "");
      if (exerciseIds.has(id)) dailyCounts[id] = (dailyCounts[id] || 0) + Number(value || 0);
    }
    for (const [exercise, count] of Object.entries(dailyCounts)) {
      if (count > 0) {
        imported.push({
          date,
          timestamp: new Date(`${date}T12:00:00`).toISOString(),
          exercise,
          name: EXERCISES.find((item) => item.id === exercise)?.name || exercise,
          count,
        });
      }
    }
  }
  records.push(...imported);
  const dailySeedGoals = seedGoals.daily || {};
  const importedGoals = {};
  for (const [exercise, goal] of Object.entries(dailySeedGoals)) {
    const id = exercise.replace(/^(left|right)_/, "");
    if (!exerciseIds.has(id)) continue;
    if (exercise.startsWith("left_") || exercise.startsWith("right_")) {
      importedGoals[id] = (importedGoals[id] || 0) + Number(goal || 0);
    } else if (!(id in importedGoals)) {
      importedGoals[id] = Number(goal || 0);
    }
  }
  goals = { ...DEFAULT_GOALS, ...importedGoals, ...savedGoals };
  if (savedWeeklyGoal === null) {
    weeklyGoal = Number(seedGoals.weekly?.total_workouts || weeklyGoal);
  }
  saveRecords();
  localStorage.setItem("aurex-daily-goals", JSON.stringify(goals));
  localStorage.setItem("aurex-weekly-goal", String(weeklyGoal));
  localStorage.setItem("aurex-seed-import-v1", "complete");
}
importSeedData();

let count = 0;
let selectedExerciseId = localStorage.getItem("aurex-exercise") || "squat";
let poseTracker;
let cameraReady = false;
let isCameraSource = true;
let activeStream;
let videoObjectUrl;
let lastInference = 0;
let frameInProgress = false;
let trackerRequestId = 0;
let animationLoopStarted = false;
let statsTab = "today";
let visibleMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let toastTimer;
let angleHistory = [];
let lastCountTime = 0;
const exerciseStages = { left: null, right: null };
let cameraSampleAt = 0;
let cameraSampleFrames = 0;
let cameraFps = 0;
let inferenceFps = 0;
let inferenceCompletedAt = 0;

function activeExercise() {
  return EXERCISES.find((exercise) => exercise.id === selectedExerciseId) || EXERCISES[0];
}

function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2800);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function setStage(stage, hint) {
  stageValue.textContent = stage;
  stageHint.textContent = hint;
}

function setCameraMessage(title, message) {
  cameraState.textContent = title;
  cameraPlaceholder.style.display = "grid";
  cameraPlaceholder.querySelector("strong").textContent = title;
  cameraPlaceholder.querySelector("span").textContent = message;
}

function setCount(value) {
  count = Math.max(0, Math.floor(value));
  repCount.textContent = String(count);
}

function persistSettings() {
  localStorage.setItem("aurex-settings", JSON.stringify(settings));
}

function fillExerciseSelect() {
  exerciseSelect.innerHTML = EXERCISES
    .map(({ id, name }) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`)
    .join("");
  if (!EXERCISES.some(({ id }) => id === selectedExerciseId)) selectedExerciseId = "squat";
  exerciseSelect.value = selectedExerciseId;
  exerciseName.textContent = activeExercise().name;
}

function angleAt(a, b, c) {
  const radians = Math.atan2(c.y - b.y, c.x - b.x) -
    Math.atan2(a.y - b.y, a.x - b.x);
  const degrees = Math.abs(radians * 180 / Math.PI);
  return Math.round(degrees > 180 ? 360 - degrees : degrees);
}

function findExerciseAngles(landmarks, exercise) {
  const angles = {};
  for (const side of ["left", "right"]) {
    const points = exercise.keypoints[side].map((index) => landmarks[index]);
    if (points.some((point) => !point || (point.visibility ?? 0) < 0.5)) {
      angles[side] = null;
    } else {
      angles[side] = angleAt(...points);
    }
  }
  return angles;
}

function playRepSound(nextCount) {
  if (!settings.sound) return;
  const exercise = activeExercise();
  const todayCount = totalCount(recordsOn(dateKey(new Date())).filter((record) => record.exercise === exercise.id));
  const dailyGoal = Number(goals[exercise.id] || 0);
  const crossedGoal = dailyGoal > 0 && todayCount + count < dailyGoal && todayCount + nextCount >= dailyGoal;
  const sound = crossedGoal ? "succeed" : nextCount % 10 === 0 ? "milestone" : "count";
  const audio = new Audio(`/sounds/${sound}.mp3`);
  audio.play().catch((error) => console.error(`Could not play ${sound} sound:`, error));
}

function incrementRep() {
  const nextCount = count + 1;
  playRepSound(nextCount);
  setCount(nextCount);
}

function smoothAngle(angle) {
  angleHistory.push(angle);
  if (angleHistory.length > 5) angleHistory.shift();
  if (angleHistory.length < 3) return angle;
  const sorted = [...angleHistory].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const average = angleHistory.reduce((total, value) => total + value, 0) / angleHistory.length;
  const variance = angleHistory.reduce((total, value) => total + (value - average) ** 2, 0) / angleHistory.length;
  const deviation = Math.sqrt(variance);
  const valid = angleHistory.filter((value) => Math.abs(value - median) <= 2 * deviation);
  return valid.length ? valid.reduce((total, value) => total + value, 0) / valid.length : angle;
}

function updateCounter(angles) {
  const exercise = activeExercise();
  const availableAngles = Object.values(angles).filter((angle) => angle !== null);
  if (!availableAngles.length) {
    setStage("No pose", "Move fully into the camera frame");
    return;
  }

  const rawAverage = availableAngles.reduce((total, angle) => total + angle, 0) / availableAngles.length;
  const displayedAngle = exercise.isLegExercise ? rawAverage : smoothAngle(rawAverage);
  angleValue.textContent = `${Math.round(displayedAngle)}°`;
  const now = Date.now();
  let counted = false;

  if (exercise.isLegExercise) {
    const timingAllowed = now - lastCountTime >= 500;
    let repsCounted = 0;
    for (const side of ["left", "right"]) {
      const angle = angles[side];
      if (angle === null) continue;
      const startReached = exercise.direction === "decreasing"
        ? angle > exercise.downAngle
        : angle > exercise.upAngle;
      const targetReached = exercise.direction === "decreasing"
        ? angle < exercise.upAngle
        : angle < exercise.downAngle;
      const startStage = exercise.direction === "decreasing" ? "down" : "up";
      if (startReached) {
        exerciseStages[side] = startStage;
      } else if (targetReached && exerciseStages[side] === startStage && timingAllowed) {
        exerciseStages[side] = startStage === "down" ? "up" : "down";
        incrementRep();
        counted = true;
        repsCounted += 1;
      }
    }
    if (repsCounted) lastCountTime = now;
  } else if (angles.left !== null && angles.right !== null) {
    const average = displayedAngle;
    const startReached = exercise.direction === "decreasing"
      ? average > exercise.downAngle
      : average > exercise.upAngle;
    const targetReached = exercise.direction === "decreasing"
      ? average < exercise.upAngle
      : average < exercise.downAngle;
    const startStage = exercise.direction === "decreasing" ? "down" : "up";
    if (startReached) {
      exerciseStages.left = startStage;
    } else if (targetReached && exerciseStages.left === startStage && now - lastCountTime >= 500) {
      exerciseStages.left = startStage === "down" ? "up" : "down";
      lastCountTime = now;
      incrementRep();
      counted = true;
    }
  }

  const inStartPosition = Object.values(exerciseStages).includes(
    exercise.direction === "decreasing" ? "down" : "up",
  );
  setStage(
    counted ? "Rep counted" : inStartPosition ? "Ready" : "Move",
    inStartPosition ? "Move through the full range of motion" : "Return to your starting position",
  );
}

function drawPose(landmarks) {
  const width = cameraFeed.videoWidth;
  const height = cameraFeed.videoHeight;
  if (!width || !height) return;
  if (poseOverlay.width !== width || poseOverlay.height !== height) {
    poseOverlay.width = width;
    poseOverlay.height = height;
  }

  overlayContext.clearRect(0, 0, width, height);
  if (!settings.skeleton) return;
  overlayContext.lineWidth = Math.max(2, width / 320);
  overlayContext.strokeStyle = "#9c84ff";
  overlayContext.fillStyle = "#55d5f5";
  for (const [from, to] of CONNECTIONS) {
    const a = landmarks[from];
    const b = landmarks[to];
    if (!a || !b || (a.visibility ?? 1) < 0.45 || (b.visibility ?? 1) < 0.45) continue;
    overlayContext.beginPath();
    overlayContext.moveTo(a.x * width, a.y * height);
    overlayContext.lineTo(b.x * width, b.y * height);
    overlayContext.stroke();
  }
  for (const point of landmarks) {
    if ((point.visibility ?? 1) < 0.45) continue;
    overlayContext.beginPath();
    overlayContext.arc(point.x * width, point.y * height, Math.max(3, width / 160), 0, Math.PI * 2);
    overlayContext.fill();
  }
}

function processFrame(timestamp) {
  requestAnimationFrame(processFrame);
  if (cameraFeed.getVideoPlaybackQuality && timestamp - cameraSampleAt >= 1000) {
    const frameCount = cameraFeed.getVideoPlaybackQuality().totalVideoFrames;
    cameraFps = Math.round((frameCount - cameraSampleFrames) * 1000 / (timestamp - cameraSampleAt));
    cameraSampleFrames = frameCount;
    cameraSampleAt = timestamp;
  }
  if (fpsMetric) fpsMetric.textContent = `Source ${cameraFps || "--"} FPS · Model ${inferenceFps || "--"} FPS`;
  if (!poseTracker || !cameraReady || frameInProgress ||
      cameraFeed.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || timestamp - lastInference < 80) return;

  frameInProgress = true;
  lastInference = timestamp;
  const startedAt = performance.now();
  poseTracker.estimate(cameraFeed)
    .then((landmarks) => {
      if (landmarks) {
        drawPose(landmarks);
        updateCounter(findExerciseAngles(landmarks, activeExercise()));
      } else {
        overlayContext.clearRect(0, 0, poseOverlay.width, poseOverlay.height);
        updateCounter({ left: null, right: null });
      }
    })
    .catch((error) => {
      console.error("Pose processing failed:", error);
      cameraState.textContent = "Tracking error";
      setStage("Paused", "Check the browser console for model details");
    })
    .finally(() => {
      const completedAt = performance.now();
      if (inferenceCompletedAt) inferenceFps = Math.round(1000 / (completedAt - inferenceCompletedAt));
      inferenceCompletedAt = completedAt;
      frameInProgress = false;
      if (fpsMetric) fpsMetric.textContent = `Source ${cameraFps || "--"} FPS · Model ${inferenceFps} FPS`;
      if (completedAt - startedAt > 2000) console.warn(`Pose inference took ${Math.round(completedAt - startedAt)} ms.`);
    });
}

async function startPoseTracker() {
  const requestId = ++trackerRequestId;
  cameraState.textContent = "Loading RTMPose";
  try {
    const previousTracker = poseTracker;
    poseTracker = null;
    if (previousTracker) await previousTracker.dispose();
    const nextTracker = new PoseTracker(settings.quality, settings.delegate);
    await nextTracker.load();
    if (requestId !== trackerRequestId) {
      await nextTracker.dispose();
      return;
    }
    poseTracker = nextTracker;
    cameraState.textContent = cameraReady ? "Live" : "Waiting for camera";
    cameraPlaceholder.style.display = cameraReady ? "none" : "grid";
    lastInference = 0;
    inferenceCompletedAt = 0;
    if (!animationLoopStarted) {
      animationLoopStarted = true;
      requestAnimationFrame(processFrame);
    }
  } catch (error) {
    console.error("Could not start pose tracking:", error);
    if (requestId !== trackerRequestId) return;
    poseTracker = null;
    setCameraMessage("Tracker unavailable", error.message || "Could not load the RTMPose models.");
  }
}

async function refreshCameraList() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  const devices = await navigator.mediaDevices.enumerateDevices();
  const cameras = devices.filter((device) => device.kind === "videoinput");
  cameraSelect.innerHTML = `<option value="">Default camera</option>${
    cameras.map((device, index) =>
      `<option value="${device.deviceId}">${device.label || `Camera ${index + 1}`}</option>`,
    ).join("")
  }`;
  cameraSelect.value = settings.cameraId;
}

function stopCameraStream() {
  if (activeStream) {
    activeStream.getTracks().forEach((track) => track.stop());
    activeStream = null;
  }
}

async function startCamera(deviceId = settings.cameraId) {
  if (!navigator.mediaDevices?.getUserMedia) {
    setCameraMessage("Camera unsupported", "Use a modern browser over HTTPS or localhost.");
    return;
  }
  try {
    stopCameraStream();
    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
      videoObjectUrl = null;
    }
    cameraFeed.srcObject = null;
    cameraFeed.removeAttribute("src");
    const video = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } };
    activeStream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    cameraFeed.srcObject = activeStream;
    await cameraFeed.play();
    cameraReady = true;
    isCameraSource = true;
    cameraSelect.disabled = false;
    $("#sourceLabel").textContent = "Camera";
    $("#useCameraButton").hidden = true;
    cameraState.textContent = poseTracker ? "Live" : "Loading RTMPose";
    cameraPlaceholder.style.display = poseTracker ? "none" : "grid";
    await refreshCameraList();
  } catch (error) {
    console.error("Could not access camera:", error);
    cameraReady = false;
    setCameraMessage("Camera unavailable", "Allow camera access or choose a connected camera.");
  }
}

function playVideoFile(file) {
  if (!file) return;
  stopCameraStream();
  if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
  videoObjectUrl = URL.createObjectURL(file);
  cameraFeed.srcObject = null;
  cameraFeed.src = videoObjectUrl;
  cameraFeed.loop = true;
  cameraFeed.play().catch((error) => console.error("Could not play selected video:", error));
  cameraReady = true;
  isCameraSource = false;
  $("#sourceLabel").textContent = file.name;
  $("#cameraState").textContent = poseTracker ? "Video tracking" : "Loading RTMPose";
  $("#cameraPlaceholder").style.display = poseTracker ? "none" : "grid";
  $("#useCameraButton").hidden = false;
  cameraSelect.disabled = true;
}

function applyVideoSettings() {
  const frame = $(".video-frame");
  frame.classList.toggle("unmirrored", !settings.mirror);
  frame.classList.toggle("rotated", settings.portrait);
  poseOverlay.style.display = settings.skeleton ? "block" : "none";
}

function saveRecords() {
  localStorage.setItem("aurex-workout-records", JSON.stringify(records));
}

function addWorkoutRecord() {
  if (!count) {
    showToast("Complete or add reps before saving a workout.");
    return;
  }
  const now = new Date();
  records.push({
    date: dateKey(now),
    timestamp: now.toISOString(),
    exercise: selectedExerciseId,
    name: activeExercise().name,
    count,
  });
  saveRecords();
  showToast(`Saved ${count} ${activeExercise().name} reps.`);
  resetCounter();
  setStage("Ready", "Workout saved. Start another set when ready.");
  if (statsTab) renderStats();
}

function recordsOn(date) {
  return records.filter((record) => record.date === date);
}

function totalCount(items) {
  return items.reduce((total, item) => total + Number(item.count || 0), 0);
}

function countsByExercise(items) {
  return items.reduce((counts, item) => {
    counts[item.exercise] = (counts[item.exercise] || 0) + Number(item.count || 0);
    return counts;
  }, {});
}

function exerciseLabel(id) {
  return EXERCISES.find((exercise) => exercise.id === id)?.name || id;
}

function progressItem(name, current, target) {
  const percentage = target > 0 ? Math.min(100, Math.round(current / target * 100)) : 0;
  return `<div class="progress-item">
    <span>${escapeHtml(name)}</span>
    <div class="progress-track"><div class="progress-fill" style="width:${percentage}%"></div></div>
    <span class="progress-value">${current} / ${target}</span>
  </div>`;
}

function renderToday() {
  const today = dateKey(new Date());
  const todayRecords = recordsOn(today);
  const counts = countsByExercise(todayRecords);
  const total = totalCount(todayRecords);
  const goalsDone = EXERCISES.filter((exercise) => (counts[exercise.id] || 0) >= Number(goals[exercise.id] || 0) && Number(goals[exercise.id] || 0) > 0).length;
  return `<div class="stats-summary">
      <article class="summary-card"><p>Reps today</p><strong>${total}</strong></article>
      <article class="summary-card"><p>Exercises completed</p><strong>${Object.keys(counts).length}</strong></article>
      <article class="summary-card"><p>Daily goals reached</p><strong>${goalsDone} / ${EXERCISES.length}</strong></article>
    </div>
    <section class="stats-card"><h2>Daily exercise goals</h2><div class="progress-list">
      ${EXERCISES.map((exercise) => progressItem(exercise.name, counts[exercise.id] || 0, Number(goals[exercise.id] || 0))).join("")}
    </div></section>`;
}

function mondayOf(date) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

function renderWeek() {
  const start = mondayOf(new Date());
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const items = recordsOn(dateKey(date));
    return `<div class="week-day ${items.length ? "worked" : ""}">
      <strong>${date.toLocaleDateString("en", { weekday: "short" })}</strong>
      <span>${totalCount(items)} reps</span>
    </div>`;
  });
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const weekRecords = records.filter((record) => record.date >= dateKey(start) && record.date <= dateKey(end));
  const daysWorked = new Set(weekRecords.map((record) => record.date)).size;
  const exerciseCounts = countsByExercise(weekRecords);
  return `<div class="stats-summary">
      <article class="summary-card"><p>Reps this week</p><strong>${totalCount(weekRecords)}</strong></article>
      <article class="summary-card"><p>Workout days</p><strong>${daysWorked} / ${weeklyGoal}</strong></article>
      <article class="summary-card"><p>Weekly goal</p><strong>${Math.min(100, Math.round(daysWorked / weeklyGoal * 100))}%</strong></article>
    </div>
    <section class="stats-card"><h2>Weekly activity</h2><div class="week-grid">${days.join("")}</div></section>
    <section class="stats-card"><h2>Exercise totals</h2><div class="progress-list">
      ${EXERCISES.filter((exercise) => exerciseCounts[exercise.id]).map((exercise) =>
        progressItem(exercise.name, exerciseCounts[exercise.id], exerciseCounts[exercise.id]),
      ).join("") || "<p>No workouts recorded this week.</p>"}
    </div></section>`;
}

function renderMonth() {
  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();
  const firstDay = new Date(year, month, 1);
  const numberOfDays = new Date(year, month + 1, 0).getDate();
  const offset = (firstDay.getDay() + 6) % 7;
  const cells = [];
  for (let index = 0; index < offset; index += 1) cells.push('<div class="calendar-day empty"></div>');
  for (let day = 1; day <= numberOfDays; day += 1) {
    const date = new Date(year, month, day);
    const items = recordsOn(dateKey(date));
    cells.push(`<div class="calendar-day ${items.length ? "worked" : ""}"><strong>${day}</strong><span>${totalCount(items) || ""}</span></div>`);
  }
  const monthRecords = records.filter((record) => record.date.startsWith(`${year}-${String(month + 1).padStart(2, "0")}-`));
  const workoutDays = new Set(monthRecords.map((record) => record.date)).size;
  return `<section class="stats-card">
      <div class="month-nav"><button type="button" data-month-shift="-1" aria-label="Previous month">‹</button>
        <strong>${visibleMonth.toLocaleDateString("en", { month: "long", year: "numeric" })}</strong>
        <button type="button" data-month-shift="1" aria-label="Next month">›</button></div>
      <div class="calendar-grid">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => `<span class="calendar-heading">${day}</span>`).join("")}${cells.join("")}</div>
    </section>
    <div class="stats-summary">
      <article class="summary-card"><p>Reps this month</p><strong>${totalCount(monthRecords)}</strong></article>
      <article class="summary-card"><p>Workout days</p><strong>${workoutDays}</strong></article>
      <article class="summary-card"><p>Sessions</p><strong>${monthRecords.length}</strong></article>
    </div>`;
}

function renderHistory() {
  const recent = [...records].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 50);
  return `<section class="stats-card"><h2>Recent workouts</h2>
    <div class="record-list">${recent.map((record) => {
      const date = new Date(record.timestamp);
      return `<div class="record-row"><span><strong>${escapeHtml(record.name || exerciseLabel(record.exercise))}</strong><br>${date.toLocaleString()}</span><span>${Number(record.count) || 0} reps</span></div>`;
    }).join("") || "<p>No saved workouts yet. Save a session from the Workout page.</p>"}</div>
  </section>`;
}

function renderGoals() {
  return `<section class="stats-card"><h2>Daily exercise targets</h2>
    <form id="goalForm" class="goal-form">
      ${EXERCISES.map((exercise) => `<label class="goal-row"><span>${escapeHtml(exercise.name)}</span>
        <input type="number" min="0" max="500" step="5" name="${exercise.id}" value="${Number(goals[exercise.id] || 0)}" aria-label="${exercise.name} daily goal"></label>`).join("")}
      <div class="goal-footer"><label for="weeklyGoal"><strong>Workout days per week</strong></label>
        <input id="weeklyGoal" type="number" min="1" max="7" value="${weeklyGoal}" aria-label="Workout days per week"></div>
      <div class="goal-footer"><span>Goals are saved in this browser.</span><button class="button primary-button" type="submit">Save goals</button></div>
    </form>
  </section>`;
}

function renderCustomExercises() {
  const list = $("#customExerciseList");
  list.innerHTML = customExercises.map((exercise) =>
    `<div class="custom-exercise-row"><span>${escapeHtml(exercise.name)}</span><button type="button" data-remove-custom="${escapeHtml(exercise.id)}">Remove</button></div>`,
  ).join("");
  list.querySelectorAll("[data-remove-custom]").forEach((button) => {
    button.addEventListener("click", () => {
      const { removeCustom } = button.dataset;
      const customIndex = customExercises.findIndex((exercise) => exercise.id === removeCustom);
      if (customIndex < 0) return;
      customExercises.splice(customIndex, 1);
      const exerciseIndex = EXERCISES.findIndex((exercise) => exercise.id === removeCustom);
      if (exerciseIndex >= 0) EXERCISES.splice(exerciseIndex, 1);
      localStorage.setItem("aurex-custom-exercises", JSON.stringify(customExercises));
      delete goals[removeCustom];
      localStorage.setItem("aurex-daily-goals", JSON.stringify(goals));
      if (selectedExerciseId === removeCustom) {
        selectedExerciseId = "squat";
        localStorage.setItem("aurex-exercise", selectedExerciseId);
        resetCounter();
      }
      fillExerciseSelect();
      renderCustomExercises();
      showToast("Custom exercise removed.");
    });
  });
}

function addCustomExercise(event) {
  event.preventDefault();
  const name = $("#customExerciseName").value.trim();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const id = `custom_${slug}`;
  const jointMap = {
    knee: { left: [11, 13, 15], right: [12, 14, 16] },
    elbow: { left: [5, 7, 9], right: [6, 8, 10] },
    hip: { left: [5, 11, 13], right: [6, 12, 14] },
    shoulder: { left: [11, 5, 7], right: [12, 6, 8] },
  };
  const leftType = $("#customLeftJoint").value;
  const rightType = $("#customRightJoint").value;
  const downAngle = Number($("#customDownAngle").value);
  const upAngle = Number($("#customUpAngle").value);
  if (!name || !slug) {
    showToast("Enter an exercise name using English letters or numbers.");
    return;
  }
  if (EXERCISES.some((exercise) => exercise.id === id)) {
    showToast("An exercise with that name already exists.");
    return;
  }
  if (downAngle === upAngle) {
    showToast("Choose different start and target angles.");
    return;
  }

  const exercise = {
    id,
    name,
    keypoints: { left: jointMap[leftType].left, right: jointMap[rightType].right },
    downAngle,
    upAngle,
    direction: upAngle < downAngle ? "decreasing" : "increasing",
    isLegExercise: $("#customLegExercise").checked,
    custom: true,
  };
  customExercises.push(exercise);
  EXERCISES.push(exercise);
  goals[id] = 0;
  localStorage.setItem("aurex-custom-exercises", JSON.stringify(customExercises));
  localStorage.setItem("aurex-daily-goals", JSON.stringify(goals));
  fillExerciseSelect();
  exerciseSelect.value = selectedExerciseId;
  renderCustomExercises();
  event.currentTarget.reset();
  showToast(`${name} added to your exercises.`);
}

function renderStats() {
  const content = $("#statsContent");
  const renderers = { today: renderToday, week: renderWeek, month: renderMonth, history: renderHistory, goals: renderGoals };
  content.innerHTML = renderers[statsTab]();
  content.querySelectorAll("[data-month-shift]").forEach((button) => {
    button.addEventListener("click", () => {
      visibleMonth.setMonth(visibleMonth.getMonth() + Number(button.dataset.monthShift));
      renderStats();
    });
  });
  const goalForm = $("#goalForm");
  if (goalForm) {
    goalForm.addEventListener("submit", (event) => {
      event.preventDefault();
      for (const exercise of EXERCISES) {
        goals[exercise.id] = Math.max(0, Number(new FormData(goalForm).get(exercise.id)) || 0);
      }
      weeklyGoal = Math.min(7, Math.max(1, Number($("#weeklyGoal").value) || 1));
      localStorage.setItem("aurex-daily-goals", JSON.stringify(goals));
      localStorage.setItem("aurex-weekly-goal", String(weeklyGoal));
      showToast("Workout goals saved.");
      renderStats();
    });
  }
}

function setView(view) {
  document.querySelectorAll(".page-view").forEach((page) => {
    const active = page.id === `${view}Page`;
    page.classList.toggle("active", active);
    page.hidden = !active;
  });
  document.querySelectorAll(".nav-item[data-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  if (view === "progress") renderStats();
}

function fillSettings() {
  $("#modelSelect").value = settings.quality;
  $("#deviceSelect").value = settings.delegate;
  $("#mirrorToggle").checked = settings.mirror;
  $("#rotationToggle").checked = settings.portrait;
  $("#skeletonToggle").checked = settings.skeleton;
  $("#soundToggle").checked = settings.sound;
  applyVideoSettings();
}

function resetCounter() {
  setCount(0);
  angleHistory = [];
  exerciseStages.left = null;
  exerciseStages.right = null;
  lastCountTime = 0;
  angleValue.textContent = "--°";
  setStage("Ready", "Move into the exercise position");
}

exerciseSelect.addEventListener("change", () => {
  selectedExerciseId = exerciseSelect.value;
  localStorage.setItem("aurex-exercise", selectedExerciseId);
  exerciseName.textContent = activeExercise().name;
  resetCounter();
});

$("#resetButton").addEventListener("click", resetCounter);
$("#increaseButton").addEventListener("click", incrementRep);
$("#decreaseButton").addEventListener("click", () => setCount(count - 1));
$("#confirmButton").addEventListener("click", addWorkoutRecord);
$("#openVideoButton").addEventListener("click", () => $("#videoFileInput").click());
$("#videoFileInput").addEventListener("change", (event) => playVideoFile(event.target.files[0]));
$("#useCameraButton").addEventListener("click", () => {
  cameraSelect.disabled = false;
  startCamera(settings.cameraId);
});
cameraSelect.addEventListener("change", () => {
  settings.cameraId = cameraSelect.value;
  persistSettings();
  startCamera(settings.cameraId);
});

document.querySelectorAll(".nav-item[data-view]").forEach((button) => {
  button.addEventListener("click", () => setView(button.dataset.view));
});

$("#modelSelect").addEventListener("change", () => {
  settings.quality = $("#modelSelect").value;
  persistSettings();
  startPoseTracker();
});
$("#deviceSelect").addEventListener("change", () => {
  settings.delegate = $("#deviceSelect").value;
  persistSettings();
  startPoseTracker();
});
$("#mirrorToggle").addEventListener("change", () => {
  settings.mirror = $("#mirrorToggle").checked;
  persistSettings();
  applyVideoSettings();
});
$("#rotationToggle").addEventListener("change", () => {
  settings.portrait = $("#rotationToggle").checked;
  persistSettings();
  applyVideoSettings();
});
$("#skeletonToggle").addEventListener("change", () => {
  settings.skeleton = $("#skeletonToggle").checked;
  persistSettings();
  applyVideoSettings();
});
$("#soundToggle").addEventListener("change", () => {
  settings.sound = $("#soundToggle").checked;
  persistSettings();
});
$("#clearDataButton").addEventListener("click", () => {
  if (!confirm("Clear all saved workout records and goals from this browser?")) return;
  records = [];
  goals = { ...DEFAULT_GOALS };
  weeklyGoal = 5;
  saveRecords();
  localStorage.setItem("aurex-daily-goals", JSON.stringify(goals));
  localStorage.setItem("aurex-weekly-goal", String(weeklyGoal));
  showToast("Workout history and goals cleared.");
});
$("#customExerciseForm").addEventListener("submit", addCustomExercise);

fillExerciseSelect();
fillSettings();
renderCustomExercises();
document.querySelectorAll("[data-stats-tab]").forEach((button) => {
  button.addEventListener("click", () => {
    statsTab = button.dataset.statsTab;
    document.querySelectorAll("[data-stats-tab]").forEach((tab) =>
      tab.classList.toggle("active", tab === button),
    );
    renderStats();
  });
});
startCamera();
startPoseTracker();
