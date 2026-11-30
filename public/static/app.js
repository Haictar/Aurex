import { PoseTracker } from "./pose-tracker.js";
import { translations } from "./translations.js";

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
const formCue = $("#formCue");
const formScoreValue = $("#formScoreValue");
const formScoreHint = $("#formScoreHint");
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
  nameHi: config.name_hi || config.name_en,
  keypoints: config.keypoints,
  downAngle: Number(config.down_angle),
  upAngle: Number(config.up_angle),
  direction: config.angle_direction || (config.up_angle < config.down_angle ? "decreasing" : "increasing"),
  isLegExercise: config.is_leg_exercise === true,
  exerciseType: config.exercise_type || "reps",
  targetSeconds: Number(config.target_seconds) || 30,
  anglePoint: config.angle_point,
  formRules: Array.isArray(config.form_rules) ? config.form_rules : [],
}));

const CONNECTIONS = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12],
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
];

const DEFAULT_GOALS = {
  squat: 20, pushup: 30, situp: 30, bicep_curl: 15, lateral_raise: 15,
  overhead_press: 15, leg_raise: 15, knee_raise: 15, knee_press: 15, crunch: 15, pullup: 10,
  lunge: 10, jumping_jack: 30, mountain_climber: 20, plank: 0, wall_sit: 0,
};
const DEFAULT_PROFILE = {
  name: "",
  age: "",
  gender: "",
  heightCm: "",
  weightKg: "",
  fitnessLevel: "beginner",
  goal: "general_fitness",
  activityLevel: "moderate",
};
const ACTIVITY_FACTORS = {
  sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9,
};
const EXERCISE_METS = {
  squat: 5, pushup: 8, situp: 4, bicep_curl: 3.5, lateral_raise: 3.5,
  overhead_press: 5, leg_raise: 4, knee_raise: 4, knee_press: 4, crunch: 4, pullup: 8,
  plank: 3.5, wall_sit: 4, lunge: 5, jumping_jack: 8, mountain_climber: 8,
};
const PLAN_LEVELS = ["beginner", "intermediate", "advanced"];
const PLAN_GOALS = ["general_fitness", "weight_loss", "muscle_gain", "stamina"];
const PLAN_EXERCISES = {
  general_fitness: ["squat", "pushup", "lunge", "plank"],
  weight_loss: ["jumping_jack", "mountain_climber", "squat", "wall_sit"],
  muscle_gain: ["squat", "pushup", "bicep_curl", "overhead_press"],
  stamina: ["jumping_jack", "lunge", "mountain_climber", "plank"],
};

function readStoredValue(key, fallback = null) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch (error) {
    console.error(`Could not read ${key} from local storage:`, error);
    return fallback;
  }
}

function writeStoredValue(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.error(`Could not save ${key} to local storage:`, error);
    showToast("Browser storage is unavailable. Changes may not persist.");
    return false;
  }
}

function removeStoredValue(key) {
  try {
    localStorage.removeItem(key);
    return true;
  } catch (error) {
    console.error(`Could not remove ${key} from local storage:`, error);
    showToast("Browser storage is unavailable. Some data could not be cleared.");
    return false;
  }
}

function readStorage(key, fallback) {
  const storedValue = readStoredValue(key);
  if (storedValue === null) return fallback;
  try {
    const value = JSON.parse(storedValue);
    return value ?? fallback;
  } catch (error) {
    console.error(`Could not parse ${key} from local storage:`, error);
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
  speech: savedSettings.speech === true,
  cameraId: savedSettings.cameraId || "",
  theme: ["system", "light", "dark"].includes(savedSettings.theme) ? savedSettings.theme : "light",
  language: savedSettings.language === "hi" ? "hi" : "en",
  reminderEnabled: savedSettings.reminderEnabled === true,
  reminderTime: /^\d{2}:\d{2}$/.test(savedSettings.reminderTime || "") ? savedSettings.reminderTime : "18:00",
  lastReminderDate: savedSettings.lastReminderDate || "",
};
const savedProfile = readStorage("aurex-profile", {});
let profile = { ...DEFAULT_PROFILE, ...savedProfile };
const customExerciseData = readStorage("aurex-custom-exercises", []);
const MIRROR_KEYPOINT = { 5: 6, 6: 5, 7: 8, 8: 7, 9: 10, 10: 9, 11: 12, 12: 11, 13: 14, 14: 13, 15: 16, 16: 15 };
const LEGACY_CUSTOM_JOINTS = {
  "23,25,27": [11, 13, 15],
  "11,13,15": [5, 7, 9],
  "11,23,25": [5, 11, 13],
  "23,11,13": [11, 5, 7],
};
const CUSTOM_FORM_RULES = [{
  type: "side_angle_difference",
  direction: "above",
  warning: 25,
  critical: 40,
  cue: "Move both sides evenly",
  penalty: 15,
}];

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
    nameHi: exercise.name,
    keypoints: { left, right },
    downAngle,
    upAngle,
    direction: exercise.direction || (upAngle < downAngle ? "decreasing" : "increasing"),
    isLegExercise: exercise.isLegExercise === true,
    exerciseType: "reps",
    targetSeconds: 30,
    formRules: Array.isArray(exercise.formRules) && exercise.formRules.length
      ? exercise.formRules
      : CUSTOM_FORM_RULES,
    custom: true,
  };
}
const customExercises = Array.isArray(customExerciseData)
  ? customExerciseData.map(normalizeCustomExercise).filter(Boolean)
  : [];
EXERCISES.push(...customExercises);
const savedGoals = readStorage("aurex-daily-goals", {});
let goals = { ...DEFAULT_GOALS, ...savedGoals };
const savedWeeklyGoal = readStoredValue("aurex-weekly-goal");
let weeklyGoal = Number(savedWeeklyGoal || 5);
let records = readStorage("aurex-workout-records", []);
if (!Array.isArray(records)) records = [];
let weeklySchedule = readStorage("aurex-weekly-schedule", {});
if (!weeklySchedule || typeof weeklySchedule !== "object" || Array.isArray(weeklySchedule)) weeklySchedule = {};
let scheduleCompletions = readStorage("aurex-schedule-completions", {});
if (!scheduleCompletions || typeof scheduleCompletions !== "object" || Array.isArray(scheduleCompletions)) {
  scheduleCompletions = {};
}

function importSeedData() {
  if (readStoredValue("aurex-seed-import-v1") === "complete") return;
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
  writeStoredValue("aurex-daily-goals", JSON.stringify(goals));
  writeStoredValue("aurex-weekly-goal", String(weeklyGoal));
  writeStoredValue("aurex-seed-import-v1", "complete");
}
importSeedData();

let count = 0;
let selectedExerciseId = readStoredValue("aurex-exercise", "squat") || "squat";
let repFormScores = [];
let lastFormAssessment = null;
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
let lastSpokenCueAt = 0;
let sessionStartedAt = null;
let holdTimerStartedAt = null;
let holdTimerElapsedMs = 0;
let holdTimerInterval = null;
let guidedSession = null;
let guidedInterval = null;
let pendingInstallPrompt = null;
let languageObserver;

function activeExercise() {
  return EXERCISES.find((exercise) => exercise.id === selectedExerciseId) || EXERCISES[0];
}

function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const originalTextByNode = new WeakMap();
const localizedTextByNode = new WeakMap();
const originalAttributesByElement = new WeakMap();
const localizedAttributesByElement = new WeakMap();

function translateUiText(text) {
  if (settings.language !== "hi") return text;
  const dictionary = translations.hi;
  if (dictionary[text]) return dictionary[text];
  let match = text.match(/^(\d+(?:\.\d+)?) days?$/);
  if (match) return `${match[1]} दिन`;
  match = text.match(/^(\d+(?:\.\d+)?) min$/);
  if (match) return `${match[1]} मिनट`;
  match = text.match(/^(\d+(?:\.\d+)?) sec$/);
  if (match) return `${match[1]} सेकंड`;
  match = text.match(/^(\d+) exercises$/);
  if (match) return `${match[1]} व्यायाम`;
  match = text.match(/^(\d+) sets$/);
  if (match) return `${match[1]} सेट`;
  match = text.match(/^about (\d+) min$/);
  if (match) return `लगभग ${match[1]} मिनट`;
  match = text.match(/^(\d+(?:\.\d+)?) reps$/);
  if (match) return `${match[1]} रेप`;
  match = text.match(/^Suggested: (\d+)$/);
  if (match) return `सुझाव: ${match[1]}`;
  match = text.match(/^Form (\d+)\/100$/);
  if (match) return `फ़ॉर्म ${match[1]}/100`;
  match = text.match(/^Set (\d+) of (\d+)$/);
  if (match) return `सेट ${match[1]} / ${match[2]}`;
  match = text.match(/^Exercise (\d+) of (\d+)$/);
  if (match) return `व्यायाम ${match[1]} / ${match[2]}`;
  match = text.match(/^(\d+) sec remaining$/);
  if (match) return `${match[1]} सेकंड शेष`;
  match = text.match(/^(\d+) second hold saved\.$/);
  if (match) return `${match[1]} सेकंड का होल्ड सेव हुआ।`;
  match = text.match(/^Badge unlocked: (.+)!$/);
  if (match) return `बैज अनलॉक हुआ: ${translateUiText(match[1])}!`;
  match = text.match(/^(\d+) badges unlocked!$/);
  if (match) return `${match[1]} बैज अनलॉक हुए!`;
  match = text.match(/^(\d+) of (\d+) reps scored · set average$/);
  if (match) return `${match[1]}/${match[2]} रेप स्कोर · सेट औसत`;
  match = text.match(/^(\d+) \/ (\d+) points to (Beginner|Active|Athlete|Elite)$/);
  if (match) {
    const level = dictionary[match[3]] || match[3];
    return `${match[1]} / ${match[2]} अंक · अगला स्तर ${level}`;
  }
  match = text.match(/^Saved (\d+) (.+) reps.*$/);
  if (match) return `${match[1]} ${dictionary[match[2]] || match[2]} रेप सेव हुए।`;
  match = text.match(/^(\d+) reps$/);
  if (match) return `${match[1]} रेप`;
  if (text.includes(" · ")) {
    const parts = text.split(" · ");
    const translatedParts = parts.map((part) => translateUiText(part));
    if (translatedParts.some((part, index) => part !== parts[index])) return translatedParts.join(" · ");
  }
  return text;
}

function translateTextNode(node) {
  const current = node.nodeValue;
  const previousLocalized = localizedTextByNode.get(node);
  const original = previousLocalized === current ? originalTextByNode.get(node) : current;
  originalTextByNode.set(node, original);
  const translated = translateUiText(original);
  if (translated !== current) {
    localizedTextByNode.set(node, translated);
    node.nodeValue = translated;
  } else {
    localizedTextByNode.set(node, current);
  }
}

function translateElementAttributes(element) {
  let originals = originalAttributesByElement.get(element);
  let localized = localizedAttributesByElement.get(element);
  if (!originals) {
    originals = {};
    localized = {};
    originalAttributesByElement.set(element, originals);
    localizedAttributesByElement.set(element, localized);
  }
  for (const name of ["aria-label", "placeholder", "title"]) {
    const current = element.getAttribute(name);
    if (current === null) continue;
    const original = localized[name] === current ? originals[name] : current;
    originals[name] = original;
    localized[name] = translateUiText(original);
    if (localized[name] !== current) element.setAttribute(name, localized[name]);
  }
}

function translateDocument() {
  document.documentElement.lang = settings.language;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    translateTextNode(node);
    node = walker.nextNode();
  }
  document.body.querySelectorAll("*").forEach(translateElementAttributes);
}

function observeUiText() {
  languageObserver?.disconnect();
  languageObserver = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "characterData") translateTextNode(mutation.target);
      if (mutation.type === "attributes") translateElementAttributes(mutation.target);
      for (const node of mutation.addedNodes || []) {
        if (node.nodeType === Node.TEXT_NODE) translateTextNode(node);
        else if (node.nodeType === Node.ELEMENT_NODE) {
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          let textNode = walker.nextNode();
          while (textNode) {
            translateTextNode(textNode);
            textNode = walker.nextNode();
          }
          translateElementAttributes(node);
          node.querySelectorAll?.("*").forEach(translateElementAttributes);
        }
      }
    }
  });
  languageObserver.observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ["aria-label", "placeholder", "title"],
  });
}

function calculateProfileEstimates(candidate) {
  const age = Number(candidate.age);
  const heightCm = Number(candidate.heightCm);
  const weightKg = Number(candidate.weightKg);
  if (
    !Number.isFinite(age) || age < 13 || age > 120 ||
    !Number.isFinite(heightCm) || heightCm < 100 || heightCm > 250 ||
    !Number.isFinite(weightKg) || weightKg < 30 || weightKg > 350 ||
    !["male", "female", "other"].includes(candidate.gender)
  ) return null;

  const bmi = weightKg / ((heightCm / 100) ** 2);
  const sexAdjustment = candidate.gender === "male" ? 5 : candidate.gender === "female" ? -161 : -78;
  const bmr = 10 * weightKg + 6.25 * heightCm - 5 * age + sexAdjustment;
  const activityFactor = ACTIVITY_FACTORS[candidate.activityLevel] || ACTIVITY_FACTORS.moderate;
  const category = bmi < 18.5 ? "Underweight"
    : bmi < 25 ? "Healthy range"
      : bmi < 30 ? "Overweight" : "Obesity range";
  return { bmi, bmr, dailyCalories: bmr * activityFactor, category };
}

function collectProfileForm() {
  return {
    name: $("#profileName").value.trim(),
    age: $("#profileAge").value,
    gender: $("#profileGender").value,
    heightCm: $("#profileHeight").value,
    weightKg: $("#profileWeight").value,
    fitnessLevel: $("#profileFitnessLevel").value,
    goal: $("#profileGoal").value,
    activityLevel: $("#profileActivity").value,
  };
}

function renderProfileEstimates(candidate) {
  const estimates = calculateProfileEstimates(candidate);
  if (!estimates) {
    $("#bmiValue").textContent = "--";
    $("#bmiCategory").textContent = "Add valid profile details";
    $("#bmrValue").textContent = "--";
    $("#dailyCaloriesValue").textContent = "--";
    $("#profileTip").textContent = "Add your age, height, weight, and gender to calculate estimates.";
    return;
  }

  $("#bmiValue").textContent = estimates.bmi.toFixed(1);
  $("#bmiCategory").textContent = estimates.category;
  $("#bmrValue").textContent = `${Math.round(estimates.bmr).toLocaleString()} kcal`;
  $("#dailyCaloriesValue").textContent = `${Math.round(estimates.dailyCalories).toLocaleString()} kcal`;
  const tips = {
    weight_loss: "For weight loss, focus on sustainable habits and gradual changes rather than severe restriction.",
    muscle_gain: "For muscle gain, pair progressive strength training with recovery and adequate nutrition.",
    stamina: "For stamina, build training volume gradually and include rest days.",
    general_fitness: "For general fitness, aim for a balanced mix of strength, movement, and recovery.",
  };
  $("#profileTip").textContent = `${tips[candidate.goal] || tips.general_fitness}${candidate.gender === "other" ? " BMR uses a midpoint sex coefficient for this estimate." : ""}`;
}

function fillProfileForm() {
  $("#profileName").value = profile.name || "";
  $("#profileAge").value = profile.age || "";
  $("#profileGender").value = profile.gender || "";
  $("#profileHeight").value = profile.heightCm || "";
  $("#profileWeight").value = profile.weightKg || "";
  $("#profileFitnessLevel").value = profile.fitnessLevel || "beginner";
  $("#profileGoal").value = profile.goal || "general_fitness";
  $("#profileActivity").value = profile.activityLevel || "moderate";
  renderProfileEstimates(profile);
}

function caloriesForWorkout(reps, exerciseId, weightKg, durationSeconds) {
  const weight = Number(weightKg);
  const count = Number(reps);
  const duration = Number(durationSeconds);
  if (!Number.isFinite(weight) || weight <= 0 || !Number.isFinite(count) ||
      (count <= 0 && (!Number.isFinite(duration) || duration <= 0))) return null;
  const durationMinutes = Math.max(0, duration > 0 ? duration : count * 3.5) / 60;
  const met = EXERCISE_METS[exerciseId] || 3.5;
  return met * 3.5 * weight / 200 * durationMinutes;
}

function caloriesForRecord(record) {
  if (record.calories !== null && record.calories !== undefined && Number.isFinite(Number(record.calories))) {
    return Number(record.calories);
  }
  return caloriesForWorkout(record.count, record.exercise, profile.weightKg, record.durationSec);
}

function caloriesForRecords(items) {
  const values = items.map(caloriesForRecord).filter(Number.isFinite);
  return values.length ? values.reduce((total, value) => total + value, 0) : null;
}

function formatCalories(value) {
  if (!Number.isFinite(value)) return "--";
  const formatted = value < 10 ? value.toFixed(1) : Math.round(value).toLocaleString();
  return `${formatted} kcal`;
}

function updateSessionCalories() {
  const isTimed = activeExercise().exerciseType === "timer";
  const duration = isTimed
    ? currentHoldMilliseconds() / 1000
    : count
      ? Math.max(count * 2.5, sessionStartedAt === null ? count * 3.5 : (Date.now() - sessionStartedAt) / 1000)
      : null;
  $("#caloriesValue").textContent = formatCalories(
    caloriesForWorkout(isTimed ? 0 : count, selectedExerciseId, profile.weightKg, duration),
  );
}

function formatClock(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = Math.floor(totalSeconds % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function currentHoldMilliseconds() {
  return holdTimerElapsedMs + (holdTimerStartedAt === null ? 0 : Date.now() - holdTimerStartedAt);
}

function resetHoldTimer() {
  if (holdTimerInterval) clearInterval(holdTimerInterval);
  holdTimerInterval = null;
  holdTimerStartedAt = null;
  holdTimerElapsedMs = 0;
  $("#holdTimerValue").textContent = "00:00";
  $("#holdTimerHint").textContent = `${activeExercise().name} · Start when you are ready`;
  $("#holdTimerToggle").textContent = "Start";
  $("#saveHoldButton").disabled = true;
}

function updateHoldTimer() {
  const elapsedSeconds = Math.floor(currentHoldMilliseconds() / 1000);
  $("#holdTimerValue").textContent = formatClock(elapsedSeconds);
  $("#saveHoldButton").disabled = elapsedSeconds < 1;
  updateSessionCalories();
  if (guidedSession && guidedSession.phase === "work") {
    const step = guidedSession.steps[guidedSession.stepIndex];
    if (step && step.targetSeconds) {
      const remaining = Math.max(0, step.targetSeconds - elapsedSeconds);
      $("#guidedProgressLabel").textContent = `${formatClock(remaining)} remaining`;
      if (remaining === 0) completeGuidedStep();
    }
  }
}

function toggleHoldTimer() {
  if (guidedSession) return;
  if (holdTimerStartedAt !== null) {
    holdTimerElapsedMs = currentHoldMilliseconds();
    holdTimerStartedAt = null;
    clearInterval(holdTimerInterval);
    holdTimerInterval = null;
    $("#holdTimerToggle").textContent = "Resume";
    $("#holdTimerHint").textContent = "Paused";
    return;
  }
  holdTimerStartedAt = Date.now();
  $("#holdTimerToggle").textContent = "Pause";
  $("#holdTimerHint").textContent = "Hold steady";
  if (!holdTimerInterval) holdTimerInterval = setInterval(updateHoldTimer, 250);
  updateHoldTimer();
}

function saveTimedHold() {
  if (guidedSession) return;
  const seconds = Math.floor(currentHoldMilliseconds() / 1000);
  if (seconds < 1) return;
  const saved = persistWorkoutSession({
    exerciseId: selectedExerciseId,
    count: 0,
    seconds,
    durationSec: seconds,
    formScores: [],
  });
  if (!saved) return;
  if (saved.unlockedBadges.length) showBadgeUnlocks(saved.unlockedBadges);
  else showToast(`${seconds} second hold saved.`);
  resetHoldTimer();
  if (!$("#progressPage").hidden) renderStats();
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
  updateSessionCalories();
}

function persistSettings() {
  writeStoredValue("aurex-settings", JSON.stringify(settings));
}

function fillExerciseSelect() {
  exerciseSelect.innerHTML = EXERCISES
    .map(({ id, name }) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`)
    .join("");
  if (!EXERCISES.some(({ id }) => id === selectedExerciseId)) selectedExerciseId = "squat";
  exerciseSelect.value = selectedExerciseId;
  exerciseName.textContent = activeExercise().name;
  setExerciseMode();
}

function setExerciseMode() {
  const isTimed = activeExercise().exerciseType === "timer";
  $("#holdTimerHint").textContent = `${activeExercise().name} · Start when you are ready`;
  $("#repMetricCard").hidden = isTimed;
  $("#repSessionActions").hidden = isTimed;
  $("#holdTimerCard").hidden = !isTimed || Boolean(guidedSession);
  $("#guidedSessionCard").hidden = !guidedSession;
}

function selectExercise(exerciseId, persist = true) {
  selectedExerciseId = EXERCISES.some((exercise) => exercise.id === exerciseId) ? exerciseId : "squat";
  exerciseSelect.value = selectedExerciseId;
  exerciseName.textContent = activeExercise().name;
  if (persist) writeStoredValue("aurex-exercise", selectedExerciseId);
  resetCounter();
  setExerciseMode();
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

function visibleLandmark(landmarks, index) {
  const point = landmarks[index];
  return point && (point.visibility ?? 0) >= 0.5 ? point : null;
}

function midpoint(landmarks, indexes) {
  const points = indexes.map((index) => visibleLandmark(landmarks, index)).filter(Boolean);
  if (!points.length) return null;
  return points.reduce((center, point) => ({
    x: center.x + point.x / points.length,
    y: center.y + point.y / points.length,
  }), { x: 0, y: 0 });
}

function averageAngle(angles) {
  const available = Object.values(angles).filter(Number.isFinite);
  return available.length
    ? available.reduce((total, angle) => total + angle, 0) / available.length
    : null;
}

function measureFormRule(rule, landmarks, angles, exerciseAngle) {
  if (rule.type === "exercise_angle") return exerciseAngle;
  if (rule.type === "side_angle_difference") {
    return Number.isFinite(angles.left) && Number.isFinite(angles.right)
      ? Math.abs(angles.left - angles.right)
      : null;
  }
  if (rule.type === "torso_lean") {
    const shoulders = midpoint(landmarks, [5, 6]);
    const hips = midpoint(landmarks, [11, 12]);
    if (!shoulders || !hips) return null;
    return Math.atan2(Math.abs(shoulders.x - hips.x), Math.abs(shoulders.y - hips.y)) * 180 / Math.PI;
  }
  if (rule.type === "torso_arch") {
    const deviations = [];
    for (const [shoulderIndex, hipIndex, ankleIndex] of [[5, 11, 15], [6, 12, 16]]) {
      const shoulder = visibleLandmark(landmarks, shoulderIndex);
      const hip = visibleLandmark(landmarks, hipIndex);
      const ankle = visibleLandmark(landmarks, ankleIndex);
      if (shoulder && hip && ankle) deviations.push(180 - angleAt(shoulder, hip, ankle));
    }
    return deviations.length ? Math.max(...deviations) : null;
  }
  if (rule.type === "knee_valgus") {
    const leftHip = visibleLandmark(landmarks, 11);
    const rightHip = visibleLandmark(landmarks, 12);
    if (!leftHip || !rightHip || Math.abs(leftHip.x - rightHip.x) < 0.06) return null;
    const hips = midpoint(landmarks, [11, 12]);
    if (!hips) return null;
    const deviations = [];
    for (const [kneeIndex, ankleIndex] of [[13, 15], [14, 16]]) {
      const knee = visibleLandmark(landmarks, kneeIndex);
      const ankle = visibleLandmark(landmarks, ankleIndex);
      if (knee && ankle) {
        deviations.push(Math.abs(ankle.x - hips.x) - Math.abs(knee.x - hips.x));
      }
    }
    return deviations.length ? Math.max(...deviations) : null;
  }
  if (rule.type === "body_line") {
    const offsets = [];
    for (const [shoulderIndex, hipIndex, ankleIndex] of [[5, 11, 15], [6, 12, 16]]) {
      const shoulder = visibleLandmark(landmarks, shoulderIndex);
      const hip = visibleLandmark(landmarks, hipIndex);
      const ankle = visibleLandmark(landmarks, ankleIndex);
      if (!shoulder || !hip || !ankle || Math.abs(ankle.x - shoulder.x) < 0.08) continue;
      const expectedHipY = shoulder.y +
        (ankle.y - shoulder.y) * (hip.x - shoulder.x) / (ankle.x - shoulder.x);
      offsets.push(hip.y - expectedHipY);
    }
    return offsets.length
      ? offsets.reduce((largest, offset) => Math.abs(offset) > Math.abs(largest) ? offset : largest, 0)
      : null;
  }
  if (rule.type === "elbow_width") {
    const shoulders = [visibleLandmark(landmarks, 5), visibleLandmark(landmarks, 6)];
    const elbows = [visibleLandmark(landmarks, 7), visibleLandmark(landmarks, 8)];
    if (shoulders.some((point) => !point) || elbows.some((point) => !point)) return null;
    const shoulderWidth = Math.abs(shoulders[1].x - shoulders[0].x);
    return shoulderWidth >= 0.08 ? Math.abs(elbows[1].x - elbows[0].x) / shoulderWidth : null;
  }
  if (rule.type === "head_forward") {
    const ears = midpoint(landmarks, [3, 4]);
    const shoulders = midpoint(landmarks, [5, 6]);
    return ears && shoulders ? Math.abs(ears.x - shoulders.x) : null;
  }
  if (rule.type === "wrist_stack") {
    const offsets = [];
    for (const [elbowIndex, wristIndex] of [[7, 9], [8, 10]]) {
      const elbow = visibleLandmark(landmarks, elbowIndex);
      const wrist = visibleLandmark(landmarks, wristIndex);
      if (elbow && wrist) offsets.push(Math.abs(wrist.x - elbow.x));
    }
    return offsets.length ? Math.max(...offsets) : null;
  }
  if (rule.type === "leg_swing") {
    const hips = midpoint(landmarks, [11, 12]);
    const ankles = midpoint(landmarks, [15, 16]);
    return hips && ankles ? Math.abs(ankles.x - hips.x) : null;
  }
  if (rule.type === "knee_lift") {
    const lifts = [];
    for (const [hipIndex, kneeIndex] of [[11, 13], [12, 14]]) {
      const hip = visibleLandmark(landmarks, hipIndex);
      const knee = visibleLandmark(landmarks, kneeIndex);
      if (hip && knee) lifts.push(hip.y - knee.y);
    }
    return lifts.length
      ? lifts.reduce((total, lift) => total + lift, 0) / lifts.length
      : null;
  }
  return null;
}

function formRuleIsActive(rule, exerciseAngle) {
  if (!rule.when) return true;
  if (!Number.isFinite(exerciseAngle)) return false;
  if (Number.isFinite(rule.when.angleMin) && exerciseAngle < rule.when.angleMin) return false;
  if (Number.isFinite(rule.when.angleMax) && exerciseAngle > rule.when.angleMax) return false;
  return true;
}

function assessForm(landmarks, exercise, angles) {
  const exerciseAngle = averageAngle(angles);
  let measuredRules = 0;
  let penalty = 0;
  let state = "green";
  let cue = "Good form";
  let highestSeverity = 0;
  let highestPenalty = 0;

  for (const rule of exercise.formRules || []) {
    const metric = measureFormRule(rule, landmarks, angles, exerciseAngle);
    if (!Number.isFinite(metric)) continue;
    measuredRules += 1;
    if (!formRuleIsActive(rule, exerciseAngle)) continue;

    const value = rule.direction === "absolute" ? Math.abs(metric) : metric;
    const isCritical = rule.direction === "below"
      ? value <= rule.critical
      : value >= rule.critical;
    const isWarning = rule.direction === "below"
      ? value <= rule.warning
      : value >= rule.warning;
    if (!isWarning) continue;

    const severity = isCritical ? 2 : 1;
    const rulePenalty = isCritical ? Number(rule.penalty || 10) * 1.5 : Number(rule.penalty || 10);
    if (!rule.liveOnly) penalty += rulePenalty;
    if (severity > highestSeverity || (severity === highestSeverity && rulePenalty > highestPenalty)) {
      highestSeverity = severity;
      highestPenalty = rulePenalty;
      state = isCritical ? "red" : "amber";
      cue = metric > 0
        ? rule.cuePositive || rule.cue
        : rule.cueNegative || rule.cue;
    }
  }

  if (!measuredRules) {
    return { score: null, state: "neutral", cue: "Move into view for form feedback" };
  }
  return { score: Math.max(0, Math.round(100 - penalty)), state, cue };
}

function updateFormCue(assessment) {
  lastFormAssessment = assessment;
  formCue.hidden = !Number.isFinite(assessment.score);
  if (formCue.hidden) return;
  formCue.dataset.state = assessment.state;
  formCue.textContent = assessment.cue;
  if (settings.speech && assessment.state !== "green") speakFormCue(assessment.cue);
}

function speakFormCue(cue) {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) return;
  const now = Date.now();
  if (now - lastSpokenCueAt < 4000) return;
  lastSpokenCueAt = now;
  try {
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(cue));
  } catch (error) {
    console.error("Could not speak form feedback:", error);
  }
}

function averageFormScore(scores) {
  const measured = scores.filter(Number.isFinite);
  if (!measured.length) return null;
  return Math.round(measured.reduce((total, score) => total + score, 0) / measured.length);
}

function updateFormScoreDisplay() {
  const score = averageFormScore(repFormScores);
  const scoredReps = repFormScores.filter(Number.isFinite).length;
  formScoreValue.textContent = score === null ? "--" : `${score}/100`;
  formScoreHint.textContent = scoredReps
    ? `${scoredReps} of ${count} reps scored · set average`
    : "Form scores appear as reps are tracked";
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

function incrementRep(formScore = lastFormAssessment?.score ?? null) {
  if (activeExercise().exerciseType === "timer") return;
  if (guidedSession && guidedSession.phase !== "work") return;
  if (!count) sessionStartedAt = Date.now();
  const nextCount = count + 1;
  playRepSound(nextCount);
  repFormScores.push(Number.isFinite(formScore) ? Math.min(100, Math.max(0, Math.round(formScore))) : null);
  setCount(nextCount);
  updateFormScoreDisplay();
  if (guidedSession && guidedSession.phase === "work" && count >= guidedSession.steps[guidedSession.stepIndex].targetReps) {
    completeGuidedStep();
  }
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

function updateCounter(angles, assessment) {
  const exercise = activeExercise();
  if (exercise.exerciseType === "timer") {
    setStage("Hold", "Start the timer and hold your position");
    return;
  }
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
      } else {
        if (targetReached && exerciseStages[side] === startStage && timingAllowed) {
          exerciseStages[side] = startStage === "down" ? "up" : "down";
          incrementRep(assessment.score);
          counted = true;
          repsCounted += 1;
        }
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
    } else {
      if (targetReached && exerciseStages.left === startStage && now - lastCountTime >= 500) {
        exerciseStages.left = startStage === "down" ? "up" : "down";
        lastCountTime = now;
        incrementRep(assessment.score);
        counted = true;
      }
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
        const exercise = activeExercise();
        const angles = findExerciseAngles(landmarks, exercise);
        const assessment = assessForm(landmarks, exercise, angles);
        updateFormCue(assessment);
        updateCounter(angles, assessment);
      } else {
        overlayContext.clearRect(0, 0, poseOverlay.width, poseOverlay.height);
        updateFormCue({ score: null, state: "neutral", cue: "Move into view for form feedback" });
        updateCounter({ left: null, right: null }, { score: null });
      }
    })
    .catch((error) => {
      console.error("Pose processing failed:", error);
      cameraState.textContent = "Tracking error";
      updateFormCue({ score: null, state: "neutral", cue: "Move into view for form feedback" });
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
  return writeStoredValue("aurex-workout-records", JSON.stringify(records));
}

function backfillGoalHitRecords() {
  const byDayAndExercise = new Map();
  for (const record of records) {
    if (!record.date || !record.exercise) continue;
    const key = `${record.date}:${record.exercise}`;
    if (!byDayAndExercise.has(key)) byDayAndExercise.set(key, []);
    byDayAndExercise.get(key).push(record);
  }
  let changed = false;
  for (const [key, dayRecords] of byDayAndExercise) {
    if (dayRecords.some((record) => typeof record.goalHit === "boolean")) continue;
    const exerciseId = key.slice(key.indexOf(":") + 1);
    const target = Number(goals[exerciseId] || 0);
    dayRecords[dayRecords.length - 1].goalHit = target > 0 && totalCount(dayRecords) >= target;
    changed = true;
  }
  if (changed) saveRecords();
}

backfillGoalHitRecords();

function getAchievementStats(source = records) {
  const workouts = source.filter((record) =>
    Number(record.count) > 0 || Number(record.seconds) > 0,
  );
  const totalReps = totalCount(workouts);
  const workoutDays = [...new Set(workouts.map((record) => record.date).filter((date) =>
    typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date),
  ))].sort();
  const daySet = new Set(workoutDays);
  const today = dateKey(new Date());
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  let streakAnchor = daySet.has(today) ? today : dateKey(yesterdayDate);
  let currentStreak = 0;
  while (daySet.has(streakAnchor)) {
    currentStreak += 1;
    const previousDay = new Date(`${streakAnchor}T00:00:00`);
    previousDay.setDate(previousDay.getDate() - 1);
    streakAnchor = dateKey(previousDay);
  }

  let longestStreak = 0;
  let streak = 0;
  let previousDate = null;
  for (const date of workoutDays) {
    const currentDate = new Date(`${date}T00:00:00`);
    const daysApart = previousDate
      ? Math.round((currentDate - previousDate) / 86400000)
      : 0;
    streak = daysApart === 1 ? streak + 1 : 1;
    longestStreak = Math.max(longestStreak, streak);
    previousDate = currentDate;
  }

  const weeklyExercises = new Map();
  let highFormReps = 0;
  let perfectForm = false;
  let earlyBird = false;
  let nightOwl = false;
  for (const record of workouts) {
    const date = record.date;
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const week = dateKey(mondayOf(new Date(`${date}T00:00:00`)));
      if (!weeklyExercises.has(week)) weeklyExercises.set(week, new Set());
      weeklyExercises.get(week).add(record.exercise);
    }

    if (Array.isArray(record.formScores) && record.formScores.length) {
      const scores = record.formScores.filter(Number.isFinite);
      highFormReps += scores.filter((score) => score > 85).length;
      if (scores.some((score) => score >= 95)) perfectForm = true;
    } else if (Number.isFinite(record.formScore)) {
      if (record.formScore > 85) highFormReps += Number(record.count);
      if (record.formScore >= 95) perfectForm = true;
    }

    const timestamp = new Date(record.timestamp);
    if (!Number.isNaN(timestamp.getTime())) {
      const hour = timestamp.getHours();
      if (hour >= 5 && hour < 8) earlyBird = true;
      if (hour >= 21 || hour < 3) nightOwl = true;
    }
  }

  const goalHits = workouts.filter((record) => record.goalHit === true).length;

  const allRounder = [...weeklyExercises.values()].some((exerciseIds) => exerciseIds.size >= 5);
  const badges = [
    { id: "first-workout", title: "First Workout", detail: "Save your first workout.", icon: "★", unlocked: workouts.length >= 1 },
    { id: "streak-3", title: "3-Day Streak", detail: "Work out 3 days in a row.", icon: "🔥", unlocked: longestStreak >= 3 },
    { id: "streak-7", title: "7-Day Streak", detail: "Work out 7 days in a row.", icon: "⚡", unlocked: longestStreak >= 7 },
    { id: "streak-30", title: "30-Day Streak", detail: "Work out 30 days in a row.", icon: "🏆", unlocked: longestStreak >= 30 },
    { id: "reps-100", title: "100 Reps", detail: "Complete 100 total reps.", icon: "💪", unlocked: totalReps >= 100 },
    { id: "reps-500", title: "500 Reps", detail: "Complete 500 total reps.", icon: "🎯", unlocked: totalReps >= 500 },
    { id: "reps-1000", title: "1,000 Reps", detail: "Complete 1,000 total reps.", icon: "🚀", unlocked: totalReps >= 1000 },
    { id: "perfect-form", title: "Perfect Form", detail: "Score 95+ on a rep.", icon: "✨", unlocked: perfectForm },
    { id: "goal-crusher", title: "Goal Crusher", detail: "Reach a daily exercise goal.", icon: "✅", unlocked: goalHits > 0 },
    { id: "early-bird", title: "Early Bird", detail: "Save a workout from 5–8 AM.", icon: "🌅", unlocked: earlyBird },
    { id: "night-owl", title: "Night Owl", detail: "Save a workout from 9 PM–3 AM.", icon: "🌙", unlocked: nightOwl },
    { id: "all-rounder", title: "All-Rounder", detail: "Train 5 exercises in one week.", icon: "🧩", unlocked: allRounder },
  ];
  return {
    totalReps,
    totalWorkouts: workouts.length,
    currentStreak,
    longestStreak,
    highFormReps,
    goalHits,
    badges,
    points: totalReps + highFormReps + goalHits * 10,
  };
}

function getLevel(points) {
  const levels = [
    { name: "Beginner", start: 0, next: 500 },
    { name: "Active", start: 500, next: 2000 },
    { name: "Athlete", start: 2000, next: 5000 },
    { name: "Elite", start: 5000, next: null },
  ];
  const level = [...levels].reverse().find((item) => points >= item.start) || levels[0];
  const progress = level.next
    ? Math.min(100, Math.round((points - level.start) / (level.next - level.start) * 100))
    : 100;
  return { ...level, progress };
}

function showBadgeUnlocks(badges) {
  if (!badges.length) return;
  const countText = badges.length === 1
    ? `Badge unlocked: ${badges[0].title}!`
    : `${badges.length} badges unlocked!`;
  showToast(countText);
  const burst = document.createElement("div");
  burst.className = "confetti-burst";
  burst.setAttribute("aria-hidden", "true");
  const colors = ["#7c5cff", "#38bdf8", "#f7b84b", "#35c69a", "#f06d89"];
  for (let index = 0; index < 32; index += 1) {
    const piece = document.createElement("span");
    piece.style.setProperty("--x", `${Math.round(Math.random() * 360 - 180)}px`);
    piece.style.setProperty("--y", `${Math.round(Math.random() * 260 + 100)}px`);
    piece.style.setProperty("--turn", `${Math.round(Math.random() * 720)}deg`);
    piece.style.setProperty("--delay", `${Math.random() * 0.18}s`);
    piece.style.backgroundColor = colors[index % colors.length];
    burst.append(piece);
  }
  document.body.append(burst);
  setTimeout(() => burst.remove(), 1500);
}

function persistWorkoutSession({
  exerciseId = selectedExerciseId,
  count: savedCount = count,
  seconds = null,
  durationSec = sessionStartedAt === null ? savedCount * 3.5 : (Date.now() - sessionStartedAt) / 1000,
  formScores = repFormScores,
}) {
  const exercise = EXERCISES.find((item) => item.id === exerciseId);
  if (!exercise) {
    showToast("Could not save workout: exercise was not found.");
    return null;
  }
  const now = new Date();
  const formScore = averageFormScore(formScores);
  const previousBadges = new Set(getAchievementStats().badges.filter((badge) => badge.unlocked).map((badge) => badge.id));
  const todayCount = records
    .filter((record) => record.date === dateKey(now) && record.exercise === exerciseId)
    .reduce((total, record) => total + Number(record.count || 0), 0);
  const dailyTarget = Number(goals[exerciseId] || 0);
  const goalHit = savedCount > 0 && dailyTarget > 0 &&
    todayCount < dailyTarget && todayCount + savedCount >= dailyTarget;
  const savedDuration = Math.max(Number(durationSec) || 0, Number(seconds) || 0);
  const calories = caloriesForWorkout(savedCount, exerciseId, profile.weightKg, savedDuration);
  const record = {
    date: dateKey(now),
    timestamp: now.toISOString(),
    exercise: exerciseId,
    name: exercise.name,
    count: savedCount,
    formScore,
    formScores: [...formScores],
    durationSec: savedDuration,
    calories,
    goalHit,
    ...(seconds === null ? {} : { seconds, unit: "seconds" }),
  };
  records.push(record);
  if (!saveRecords()) {
    records.pop();
    return null;
  }
  const unlockedBadges = getAchievementStats().badges.filter((badge) =>
    badge.unlocked && !previousBadges.has(badge.id),
  );
  return { record, formScore, unlockedBadges };
}

function addWorkoutRecord() {
  if (!count) {
    showToast("Complete or add reps before saving a workout.");
    return;
  }
  const saved = persistWorkoutSession({
    count,
    durationSec: Math.max(
      count * 2.5,
      sessionStartedAt === null ? count * 3.5 : (Date.now() - sessionStartedAt) / 1000,
    ),
    formScores: repFormScores,
  });
  if (!saved) return;
  const { formScore, unlockedBadges } = saved;
  if (unlockedBadges.length) {
    showBadgeUnlocks(unlockedBadges);
  } else {
    showToast(formScore === null
      ? `Saved ${count} ${activeExercise().name} reps. Form was not assessed.`
      : `Saved ${count} ${activeExercise().name} reps with a ${formScore}% average form score.`);
  }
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
      <article class="summary-card"><p>Calories today</p><strong>${formatCalories(caloriesForRecords(todayRecords))}</strong></article>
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
  const locale = settings.language === "hi" ? "hi-IN" : "en";
  const start = mondayOf(new Date());
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const items = recordsOn(dateKey(date));
    return `<div class="week-day ${items.length ? "worked" : ""}">
      <strong>${date.toLocaleDateString(locale, { weekday: "short" })}</strong>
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
      <article class="summary-card"><p>Calories this week</p><strong>${formatCalories(caloriesForRecords(weekRecords))}</strong></article>
    </div>
    <section class="stats-card"><h2>Weekly activity</h2><div class="week-grid">${days.join("")}</div></section>
    <section class="stats-card"><h2>Exercise totals</h2><div class="progress-list">
      ${EXERCISES.filter((exercise) => exerciseCounts[exercise.id]).map((exercise) =>
        progressItem(exercise.name, exerciseCounts[exercise.id], exerciseCounts[exercise.id]),
      ).join("") || "<p>No workouts recorded this week.</p>"}
    </div></section>`;
}

function renderMonth() {
  const locale = settings.language === "hi" ? "hi-IN" : "en";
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
  const weekdays = Array.from({ length: 7 }, (_, index) =>
    new Date(2023, 0, index + 2).toLocaleDateString(locale, { weekday: "short" }),
  );
  return `<section class="stats-card">
      <div class="month-nav"><button type="button" data-month-shift="-1" aria-label="Previous month">‹</button>
        <strong>${visibleMonth.toLocaleDateString(locale, { month: "long", year: "numeric" })}</strong>
        <button type="button" data-month-shift="1" aria-label="Next month">›</button></div>
      <div class="calendar-grid">${weekdays.map((day) => `<span class="calendar-heading">${day}</span>`).join("")}${cells.join("")}</div>
    </section>
    <div class="stats-summary">
      <article class="summary-card"><p>Reps this month</p><strong>${totalCount(monthRecords)}</strong></article>
      <article class="summary-card"><p>Workout days</p><strong>${workoutDays}</strong></article>
      <article class="summary-card"><p>Sessions</p><strong>${monthRecords.length}</strong></article>
      <article class="summary-card"><p>Calories this month</p><strong>${formatCalories(caloriesForRecords(monthRecords))}</strong></article>
    </div>`;
}

function chartSvg(title, values, color, ariaLabel) {
  const width = 640;
  const height = 220;
  const left = 38;
  const right = 12;
  const top = 14;
  const bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const finiteValues = values.map((point) => point.value).filter(Number.isFinite);
  const maxValue = Math.max(1, ...finiteValues);
  const points = values.map((point, index) => {
    const x = left + index / Math.max(1, values.length - 1) * plotWidth;
    const y = top + plotHeight - (Number.isFinite(point.value) ? point.value / maxValue * plotHeight : 0);
    return { ...point, x, y };
  });
  const polyline = points.filter((point) => Number.isFinite(point.value))
    .map((point) => `${point.x},${point.y}`).join(" ");
  const markers = points.filter((point) => Number.isFinite(point.value)).map((point) =>
    `<circle cx="${point.x}" cy="${point.y}" r="3.5" fill="${color}"><title>${point.label}: ${point.value}</title></circle>`,
  ).join("");
  const dateLabels = points.filter((_, index) =>
    index === 0 || index === points.length - 1 || index % 4 === 0,
  ).map((point) =>
    `<text x="${point.x}" y="${height - 8}" text-anchor="middle">${point.label.slice(5)}</text>`,
  ).join("");
  return `<section class="stats-card chart-card"><h2>${title}</h2>
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${ariaLabel}">
      <line x1="${left}" y1="${top + plotHeight}" x2="${width - right}" y2="${top + plotHeight}" class="chart-axis"></line>
      <line x1="${left}" y1="${top}" x2="${left}" y2="${top + plotHeight}" class="chart-axis"></line>
      <polyline points="${polyline}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></polyline>
      ${markers}${dateLabels}
    </svg>
    <p class="chart-legend">Last 14 days · peak ${Math.round(maxValue)}${title.includes("calories") ? " kcal" : title.includes("form") ? "/100" : ""}</p>
  </section>`;
}

function renderCharts() {
  const dates = Array.from({ length: 14 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (13 - index));
    return dateKey(date);
  });
  const dailyData = dates.map((date) => {
    const items = recordsOn(date);
    const scored = items.map((record) => record.formScore).filter(Number.isFinite);
    return {
      date,
      reps: items.filter((record) => record.unit !== "seconds").reduce((total, record) => total + Number(record.count || 0), 0),
      calories: caloriesForRecords(items),
      form: scored.length ? scored.reduce((sum, score) => sum + score, 0) / scored.length : null,
    };
  });
  const labels = dailyData.map((item) => ({ label: item.date, value: item.reps }));
  const calorieValues = dailyData.map((item) => ({ label: item.date, value: item.calories }));
  const formValues = dailyData.map((item) => ({ label: item.date, value: item.form }));
  const personalRecords = new Map();
  for (const record of records) {
    if (!personalRecords.has(record.exercise)) {
      personalRecords.set(record.exercise, { reps: 0, seconds: 0, form: null });
    }
    const best = personalRecords.get(record.exercise);
    best.reps = Math.max(best.reps, Number(record.count) || 0);
    best.seconds = Math.max(best.seconds, Number(record.seconds) || 0);
    const scoreList = Array.isArray(record.formScores) ? record.formScores.filter(Number.isFinite) : [];
    const score = scoreList.length ? Math.max(...scoreList) : record.formScore;
    if (Number.isFinite(score)) best.form = best.form === null ? score : Math.max(best.form, score);
  }
  const rows = [...personalRecords.entries()].map(([id, best]) =>
    `<tr><td>${escapeHtml(exerciseLabel(id))}</td><td>${best.seconds ? `${best.seconds} sec` : `${best.reps} reps`}</td><td>${best.form === null ? "--" : `${Math.round(best.form)}/100`}</td></tr>`,
  ).join("");
  return `<div class="chart-grid">
      ${chartSvg("Reps per day", labels, "#7c5cff", "Repetitions per day for the last 14 days")}
      ${chartSvg("Calories per day", calorieValues, "#38bdf8", "Estimated calories per day for the last 14 days")}
      ${chartSvg("Form score trend", formValues, "#35c69a", "Average form score per day for the last 14 days")}
    </div>
    <section class="stats-card"><h2>Personal records</h2>
      <div class="table-scroll"><table class="records-table"><thead><tr><th>Exercise</th><th>Best set</th><th>Best form</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="3">Complete a workout to start your personal records.</td></tr>'}</tbody></table></div>
    </section>`;
}

function renderHistory() {
  const locale = settings.language === "hi" ? "hi-IN" : "en";
  const recent = [...records].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 50);
  return `<section class="stats-card"><h2>Recent workouts</h2>
    <div class="record-list">${recent.map((record) => {
      const date = new Date(record.timestamp);
      const score = Number.isFinite(record.formScore) ? `Form ${Math.round(record.formScore)}/100` : "Form not assessed";
      const workoutAmount = record.unit === "seconds"
        ? `${Number(record.seconds) || 0} sec`
        : `${Number(record.count) || 0} reps`;
      return `<div class="record-row"><span><strong>${escapeHtml(record.name || exerciseLabel(record.exercise))}</strong><br>${date.toLocaleString(locale)}</span><span>${workoutAmount}<br><small>${score} · ${formatCalories(caloriesForRecord(record))}</small></span></div>`;
    }).join("") || "<p>No saved workouts yet. Save a session from the Workout page.</p>"}</div>
  </section>`;
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function exportWorkoutHistory(format) {
  if (!records.length) {
    showToast("No workouts to export yet.");
    return;
  }
  let content;
  let mimeType;
  let extension;
  if (format === "csv") {
    const columns = [
      "date", "timestamp", "exercise", "name", "count", "unit", "seconds",
      "formScore", "formScores", "goalHit", "calories", "durationSec",
    ];
    content = [
      columns.map(csvCell).join(","),
      ...records.map((record) => columns.map((column) => csvCell(record[column])).join(",")),
    ].join("\r\n");
    mimeType = "text/csv;charset=utf-8";
    extension = "csv";
  } else {
    content = JSON.stringify(records, null, 2);
    mimeType = "application/json";
    extension = "json";
  }
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `aurex-workouts-${dateKey(new Date())}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Workout history exported.");
}

async function setReminderEnabled(enabled) {
  if (!enabled) {
    settings.reminderEnabled = false;
    persistSettings();
    showToast("Reminders are turned off.");
    return;
  }
  if (!("Notification" in window)) {
    $("#reminderToggle").checked = false;
    showToast("Notifications are not supported in this browser.");
    return;
  }
  if (!window.isSecureContext) {
    $("#reminderToggle").checked = false;
    showToast("Reminders need a secure connection (HTTPS or localhost).");
    return;
  }
  try {
    const permission = Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
    if (permission !== "granted") {
      $("#reminderToggle").checked = false;
      showToast("Notification permission is required for reminders.");
      return;
    }
    settings.reminderEnabled = true;
    persistSettings();
    showToast("Reminders are enabled. Aurex must remain open to notify you.");
  } catch (error) {
    console.error("Could not request notification permission:", error);
    $("#reminderToggle").checked = false;
    showToast("Notification permission could not be requested.");
  }
}

function checkWorkoutReminder() {
  if (!settings.reminderEnabled || !("Notification" in window) || Notification.permission !== "granted") return;
  const now = new Date();
  if (now.toTimeString().slice(0, 5) !== settings.reminderTime) return;
  const today = dateKey(now);
  if (settings.lastReminderDate === today) return;
  try {
    new Notification(translateUiText("Workout reminder"), {
      body: translateUiText("Time to move"),
      icon: "/aurex-logo.png",
    });
    settings.lastReminderDate = today;
    persistSettings();
  } catch (error) {
    console.error("Could not show workout reminder:", error);
    settings.reminderEnabled = false;
    $("#reminderToggle").checked = false;
    persistSettings();
    showToast("The workout reminder could not be shown.");
  }
}

function applyTheme() {
  const followsDarkSystem = settings.theme === "system" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  document.body.dataset.theme = settings.theme;
  document.body.classList.toggle("dark-theme", settings.theme === "dark" || followsDarkSystem);
}

function setupPwa() {
  let ready = Promise.resolve(null);
  if ("serviceWorker" in navigator) {
    ready = navigator.serviceWorker.register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      .catch((error) => {
        console.error("Could not register the service worker:", error);
        showToast("Offline setup could not be completed.");
        return null;
      });
  }
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    pendingInstallPrompt = event;
    $("#installAppButton").hidden = false;
  });
  window.addEventListener("appinstalled", () => {
    pendingInstallPrompt = null;
    $("#installAppButton").hidden = true;
    showToast("Aurex installed.");
  });
  return ready;
}

async function promptInstall() {
  if (!pendingInstallPrompt) {
    showToast("Install Aurex from your browser menu.");
    return;
  }
  try {
    await pendingInstallPrompt.prompt();
    pendingInstallPrompt = null;
    $("#installAppButton").hidden = true;
  } catch (error) {
    console.error("Could not open the install prompt:", error);
    showToast("Aurex could not be installed from this browser prompt.");
  }
}

function suggestedDailyGoals() {
  const levelBase = { beginner: 20, intermediate: 35, advanced: 50 }[profile.fitnessLevel] || 20;
  const goalFactor = {
    weight_loss: 1.2, muscle_gain: 0.9, stamina: 1.3, general_fitness: 1,
  }[profile.goal] || 1;
  const exerciseFactors = {
    squat: 1, pushup: 1, situp: 0.8, bicep_curl: 0.8, lateral_raise: 0.8,
    overhead_press: 0.8, leg_raise: 0.7, knee_raise: 0.8, knee_press: 0.8, crunch: 0.8, pullup: 0.3,
  };
  return Object.fromEntries(EXERCISES.map((exercise) => {
    if (exercise.custom) return [exercise.id, Number(goals[exercise.id] || 0)];
    if (exercise.exerciseType === "timer") return [exercise.id, 0];
    const raw = levelBase * goalFactor * (exerciseFactors[exercise.id] || 0.8);
    return [exercise.id, Math.max(5, Math.round(raw / 5) * 5)];
  }));
}

function renderGoals() {
  const suggestions = suggestedDailyGoals();
  return `<section class="stats-card"><h2>Daily exercise targets</h2>
    <form id="goalForm" class="goal-form">
      <div class="goal-suggestion"><span>Suggested from your fitness level and goal. Update your profile to personalize.</span>
        <button class="button secondary compact" id="suggestGoalsButton" type="button">Apply suggestions</button></div>
      ${EXERCISES.map((exercise) => `<label class="goal-row"><span>${escapeHtml(exercise.name)}<small>Suggested: ${suggestions[exercise.id]}</small></span>
        <input type="number" min="0" max="500" step="5" name="${exercise.id}" value="${Number(goals[exercise.id] || 0)}" aria-label="${exercise.name} daily goal"></label>`).join("")}
      <div class="goal-footer"><label for="weeklyGoal"><strong>Workout days per week</strong></label>
        <input id="weeklyGoal" type="number" min="1" max="7" value="${weeklyGoal}" aria-label="Workout days per week"></div>
      <div class="goal-footer"><span>Goals are saved in this browser.</span><button class="button primary-button" type="submit">Save goals</button></div>
    </form>
  </section>`;
}

function renderAchievements() {
  const stats = getAchievementStats();
  const level = getLevel(stats.points);
  const nextLevelText = level.next
    ? `${stats.points.toLocaleString()} / ${level.next.toLocaleString()} points to ${getLevel(level.next).name}`
    : "Maximum level reached";
  return `<div class="stats-summary achievement-summary">
      <article class="summary-card"><p>Current streak</p><strong>${stats.currentStreak} days</strong></article>
      <article class="summary-card"><p>Longest streak</p><strong>${stats.longestStreak} days</strong></article>
      <article class="summary-card"><p>Total reps</p><strong>${stats.totalReps.toLocaleString()}</strong></article>
      <article class="summary-card"><p>Total workouts</p><strong>${stats.totalWorkouts.toLocaleString()}</strong></article>
    </div>
    <section class="stats-card level-card">
      <div class="level-heading"><div><p class="eyebrow">YOUR LEVEL</p><h2>${level.name}</h2></div><strong>${stats.points.toLocaleString()} pts</strong></div>
      <div class="level-progress" role="progressbar" aria-label="Progress to next level" aria-valuenow="${level.progress}" aria-valuemin="0" aria-valuemax="100">
        <span style="width:${level.progress}%"></span>
      </div>
      <p>${nextLevelText} · Points: 1 per rep, +1 per rep with form above 85, +10 per daily goal reached.</p>
    </section>
    <section class="stats-card"><h2>Badges</h2><div class="badge-grid">
      ${stats.badges.map((badge) => `<article class="badge-card ${badge.unlocked ? "unlocked" : "locked"}">
        <span class="badge-icon" aria-hidden="true">${badge.icon}</span>
        <span class="badge-copy"><strong>${badge.title}</strong><small>${badge.detail}</small></span>
        <span class="badge-status">${badge.unlocked ? "Unlocked" : "Locked"}</span>
      </article>`).join("")}
    </div></section>`;
}

function createPlan(level, goal, minutes) {
  const reps = { beginner: 8, intermediate: 12, advanced: 15 }[level] || 8;
  const holdSeconds = { beginner: 20, intermediate: 30, advanced: 45 }[level] || 20;
  const restSeconds = { beginner: 30, intermediate: 45, advanced: 60 }[level] || 30;
  const exercises = PLAN_EXERCISES[goal] || PLAN_EXERCISES.general_fitness;
  const roundSeconds = exercises.reduce((total, exerciseId) => {
    const exercise = EXERCISES.find((item) => item.id === exerciseId);
    if (!exercise) return total;
    return total + (exercise.exerciseType === "timer" ? holdSeconds : reps * 3) + restSeconds;
  }, 0);
  const setCount = Math.max(1, Math.round(minutes * 60 / roundSeconds));
  const steps = [];
  for (const exerciseId of exercises) {
    const exercise = EXERCISES.find((item) => item.id === exerciseId);
    if (!exercise) continue;
    for (let set = 1; set <= setCount; set += 1) {
      steps.push({
        exerciseId,
        set,
        setCount,
        targetReps: exercise.exerciseType === "timer" ? 0 : reps,
        targetSeconds: exercise.exerciseType === "timer" ? holdSeconds : 0,
        restSeconds,
      });
    }
  }
  const estimatedSeconds = steps.reduce((total, step) =>
    total + (step.targetSeconds || step.targetReps * 3) + step.restSeconds,
  0);
  return {
    id: `${level}:${goal}:${minutes}`,
    level,
    goal,
    minutes,
    steps,
    restSeconds,
    estimatedMinutes: Math.max(1, Math.round(estimatedSeconds / 60)),
  };
}

function getPlanFromId(planId) {
  const [level, goal, minutesText] = String(planId || "").split(":");
  const minutes = Number(minutesText);
  if (!PLAN_LEVELS.includes(level) || !PLAN_GOALS.includes(goal) || ![15, 30, 45].includes(minutes)) return null;
  return createPlan(level, goal, minutes);
}

function allPlanOptions() {
  return PLAN_LEVELS.flatMap((level) =>
    PLAN_GOALS.flatMap((goal) => [15, 30, 45].map((minutes) => createPlan(level, goal, minutes))),
  );
}

function renderWeeklySchedule() {
  const start = mondayOf(new Date());
  const locale = settings.language === "hi" ? "hi-IN" : "en";
  const options = allPlanOptions().map((plan) =>
    `<option value="${plan.id}">${capitalize(plan.level)} · ${goalLabel(plan.goal)} · ${plan.minutes} min</option>`,
  ).join("");
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const key = dateKey(date);
    const weekday = String(date.getDay());
    const done = Boolean(scheduleCompletions[key]);
    return `<div class="schedule-row">
      <div class="schedule-day"><strong>${date.toLocaleDateString(locale, { weekday: "long" })}</strong><small>${date.toLocaleDateString(locale, { month: "short", day: "numeric" })}</small></div>
      <select data-schedule-day="${weekday}" aria-label="Plan for ${date.toLocaleDateString(locale, { weekday: "long" })}">
        <option value="">Rest day</option>${options}
      </select>
      <button class="button ${done ? "secondary" : "primary-button"} compact" type="button" data-mark-schedule="${key}" ${done ? "disabled" : ""}>${done ? "Done" : "Mark as done"}</button>
    </div>`;
  }).join("");
}

function renderPlans() {
  const goal = $("#planGoalFilter").value;
  const minutes = Number($("#planTimeFilter").value);
  $("#planCards").innerHTML = PLAN_LEVELS.map((level) => {
    const plan = createPlan(level, goal, minutes);
    const exerciseCount = new Set(plan.steps.map((step) => step.exerciseId)).size;
    return `<article class="plan-card">
      <p class="eyebrow">${capitalize(level)}</p><h2>${capitalize(level)} · ${goalLabel(goal)}</h2>
      <p>${exerciseCount} exercises · ${plan.steps[0]?.setCount || 0} sets · about ${plan.estimatedMinutes} min</p>
      <div class="plan-exercise-list">${[...new Set(plan.steps.map((step) => step.exerciseId))].map((id) =>
        `<span>${escapeHtml(exerciseLabel(id))}${activeExerciseById(id)?.exerciseType === "timer" ? " · timed hold" : ` · ${plan.steps[0]?.targetReps || 0} reps`}</span>`,
      ).join("")}</div>
      <button class="button primary-button" type="button" data-start-plan="${plan.id}">Start guided session</button>
    </article>`;
  }).join("");
  $("#weeklySchedule").innerHTML = renderWeeklySchedule();
  $("#planCards").querySelectorAll("[data-start-plan]").forEach((button) => {
    button.addEventListener("click", () => {
      const plan = getPlanFromId(button.dataset.startPlan);
      if (plan) startGuidedSession(plan);
    });
  });
  $("#weeklySchedule").querySelectorAll("[data-schedule-day]").forEach((select) => {
    select.value = weeklySchedule[select.dataset.scheduleDay] || "";
    select.addEventListener("change", () => {
      weeklySchedule[select.dataset.scheduleDay] = select.value;
      if (writeStoredValue("aurex-weekly-schedule", JSON.stringify(weeklySchedule))) showToast("Weekly schedule saved.");
    });
  });
  $("#weeklySchedule").querySelectorAll("[data-mark-schedule]").forEach((button) => {
    button.addEventListener("click", () => markScheduleDone(button.dataset.markSchedule, weeklySchedule[new Date(`${button.dataset.markSchedule}T00:00:00`).getDay()] || ""));
  });
}

function activeExerciseById(exerciseId) {
  return EXERCISES.find((exercise) => exercise.id === exerciseId);
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function goalLabel(goal) {
  return capitalize(goal.replaceAll("_", " "));
}

function markScheduleDone(date, planId) {
  scheduleCompletions[date] = { planId, completedAt: new Date().toISOString() };
  if (writeStoredValue("aurex-schedule-completions", JSON.stringify(scheduleCompletions))) {
    showToast("Schedule marked done.");
    renderPlans();
  }
}

function updateGuidedDisplay() {
  if (!guidedSession) return;
  const step = guidedSession.steps[guidedSession.stepIndex];
  if (!step) return;
  const exercise = activeExerciseById(step.exerciseId);
  $("#guidedPlanLabel").textContent = `${guidedSession.level[0].toUpperCase()}${guidedSession.level.slice(1)} · ${guidedSession.goal.replaceAll("_", " ")}`;
  $("#guidedStepLabel").textContent = guidedSession.phase === "rest"
    ? `Rest · ${formatClock(Math.ceil((guidedSession.restEndsAt - Date.now()) / 1000))}`
    : `${exercise?.name || step.exerciseId} · ${step.targetSeconds ? `${step.targetSeconds} sec` : `${step.targetReps} reps`}`;
  $("#guidedProgressLabel").textContent = `Set ${step.set} of ${step.setCount} · Exercise ${Math.floor(guidedSession.stepIndex / step.setCount) + 1} of 4`;
  $("#guidedRestControls").hidden = guidedSession.phase !== "rest";
  $("#guidedRestTimer").textContent = guidedSession.phase === "rest"
    ? formatClock(Math.max(0, Math.ceil((guidedSession.restEndsAt - Date.now()) / 1000)))
    : "";
  $("#increaseButton").disabled = guidedSession.phase !== "work";
  $("#decreaseButton").disabled = guidedSession.phase !== "work";
  $("#holdTimerCard").hidden = true;
  $("#guidedSessionCard").hidden = false;
}

function beginGuidedStep() {
  if (!guidedSession) return;
  const step = guidedSession.steps[guidedSession.stepIndex];
  if (!step) {
    finishGuidedSession();
    return;
  }
  guidedSession.phase = "work";
  guidedSession.stepStartedAt = Date.now();
  selectExercise(step.exerciseId);
  resetCounter();
  updateGuidedDisplay();
  if (step.targetSeconds) {
    holdTimerStartedAt = Date.now();
    holdTimerElapsedMs = 0;
    $("#holdTimerToggle").textContent = "Pause";
    $("#holdTimerHint").textContent = "Guided hold in progress";
    if (!holdTimerInterval) holdTimerInterval = setInterval(updateHoldTimer, 250);
  }
}

function startGuidedSession(plan) {
  stopGuidedSession(false);
  guidedSession = { ...plan, stepIndex: 0, phase: "work", restEndsAt: null };
  setView("workout");
  setExerciseMode();
  beginGuidedStep();
  guidedInterval = setInterval(() => {
    if (!guidedSession) return;
    if (guidedSession.phase === "rest") {
      updateGuidedDisplay();
      if (Date.now() >= guidedSession.restEndsAt) {
        guidedSession.stepIndex += 1;
        beginGuidedStep();
      }
    } else {
      updateGuidedDisplay();
    }
  }, 250);
}

function completeGuidedStep() {
  if (!guidedSession || guidedSession.phase !== "work") return;
  const step = guidedSession.steps[guidedSession.stepIndex];
  if (!step) return;
  const savedSeconds = step.targetSeconds || null;
  const sessionDuration = savedSeconds || Math.max(
    step.targetReps * 2.5,
    (Date.now() - (sessionStartedAt || guidedSession.stepStartedAt)) / 1000,
  );
  const saved = persistWorkoutSession({
    exerciseId: step.exerciseId,
    count: step.targetReps ? count : 0,
    seconds: savedSeconds,
    durationSec: sessionDuration,
    formScores: repFormScores,
  });
  if (!saved) return;
  if (saved.unlockedBadges.length) showBadgeUnlocks(saved.unlockedBadges);
  resetCounter();
  if (holdTimerInterval) clearInterval(holdTimerInterval);
  holdTimerInterval = null;
  holdTimerStartedAt = null;
  holdTimerElapsedMs = 0;
  if (guidedSession.stepIndex >= guidedSession.steps.length - 1) {
    finishGuidedSession();
    return;
  }
  guidedSession.phase = "rest";
  guidedSession.restEndsAt = Date.now() + step.restSeconds * 1000;
  updateGuidedDisplay();
}

function finishGuidedSession() {
  if (!guidedSession) return;
  const completedPlanId = guidedSession.id;
  stopGuidedSession(false);
  markScheduleDone(dateKey(new Date()), completedPlanId);
  resetCounter();
  setExerciseMode();
  showToast("Guided session complete!");
}

function stopGuidedSession(notify = true) {
  if (guidedInterval) clearInterval(guidedInterval);
  guidedInterval = null;
  if (holdTimerInterval) clearInterval(holdTimerInterval);
  holdTimerInterval = null;
  holdTimerStartedAt = null;
  holdTimerElapsedMs = 0;
  const wasActive = Boolean(guidedSession);
  guidedSession = null;
  $("#guidedSessionCard").hidden = true;
  $("#increaseButton").disabled = false;
  $("#decreaseButton").disabled = false;
  if (wasActive && notify) showToast("Guided session ended.");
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
      const savedExercises = writeStoredValue("aurex-custom-exercises", JSON.stringify(customExercises));
      delete goals[removeCustom];
      const savedGoals = writeStoredValue("aurex-daily-goals", JSON.stringify(goals));
      let savedSelection = true;
      if (selectedExerciseId === removeCustom) {
        selectedExerciseId = "squat";
        savedSelection = writeStoredValue("aurex-exercise", selectedExerciseId);
        resetCounter();
      }
      fillExerciseSelect();
      renderCustomExercises();
      if (savedExercises && savedGoals && savedSelection) showToast("Custom exercise removed.");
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
    formRules: CUSTOM_FORM_RULES,
    custom: true,
  };
  customExercises.push(exercise);
  EXERCISES.push(exercise);
  goals[id] = 0;
  const savedExercises = writeStoredValue("aurex-custom-exercises", JSON.stringify(customExercises));
  const savedGoals = writeStoredValue("aurex-daily-goals", JSON.stringify(goals));
  fillExerciseSelect();
  exerciseSelect.value = selectedExerciseId;
  renderCustomExercises();
  event.currentTarget.reset();
  if (savedExercises && savedGoals) showToast(`${name} added to your exercises.`);
}

function renderStats() {
  const content = $("#statsContent");
  const renderers = {
    today: renderToday, week: renderWeek, month: renderMonth, history: renderHistory, charts: renderCharts,
    goals: renderGoals, achievements: renderAchievements,
  };
  content.innerHTML = renderers[statsTab]();
  content.querySelectorAll("[data-month-shift]").forEach((button) => {
    button.addEventListener("click", () => {
      visibleMonth.setMonth(visibleMonth.getMonth() + Number(button.dataset.monthShift));
      renderStats();
    });
  });
  const goalForm = $("#goalForm");
  const suggestGoalsButton = $("#suggestGoalsButton");
  if (suggestGoalsButton) {
    suggestGoalsButton.addEventListener("click", () => {
      goals = { ...goals, ...suggestedDailyGoals() };
      if (writeStoredValue("aurex-daily-goals", JSON.stringify(goals))) {
        showToast("Profile-based goals applied.");
        renderStats();
      }
    });
  }
  if (goalForm) {
    goalForm.addEventListener("submit", (event) => {
      event.preventDefault();
      for (const exercise of EXERCISES) {
        goals[exercise.id] = Math.max(0, Number(new FormData(goalForm).get(exercise.id)) || 0);
      }
      weeklyGoal = Math.min(7, Math.max(1, Number($("#weeklyGoal").value) || 1));
      const savedGoals = writeStoredValue("aurex-daily-goals", JSON.stringify(goals));
      const savedWeeklyGoal = writeStoredValue("aurex-weekly-goal", String(weeklyGoal));
      if (savedGoals && savedWeeklyGoal) showToast("Workout goals saved.");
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
  if (view === "profile") fillProfileForm();
  if (view === "plans") renderPlans();
}

function fillSettings() {
  $("#modelSelect").value = settings.quality;
  $("#deviceSelect").value = settings.delegate;
  $("#mirrorToggle").checked = settings.mirror;
  $("#rotationToggle").checked = settings.portrait;
  $("#skeletonToggle").checked = settings.skeleton;
  $("#soundToggle").checked = settings.sound;
  $("#speechToggle").checked = settings.speech;
  $("#themeSelect").value = settings.theme;
  $("#languageSelect").value = settings.language;
  $("#reminderToggle").checked = settings.reminderEnabled;
  $("#reminderTime").value = settings.reminderTime;
  applyTheme();
  applyVideoSettings();
}

function resetCounter() {
  resetHoldTimer();
  sessionStartedAt = null;
  setCount(0);
  repFormScores = [];
  updateFormScoreDisplay();
  angleHistory = [];
  exerciseStages.left = null;
  exerciseStages.right = null;
  lastCountTime = 0;
  lastFormAssessment = null;
  formCue.hidden = true;
  angleValue.textContent = "--°";
  setStage("Ready", "Move into the exercise position");
}

function decrementRep() {
  if (!count) return;
  repFormScores.pop();
  setCount(count - 1);
  if (!count) sessionStartedAt = null;
  updateSessionCalories();
  updateFormScoreDisplay();
}

$("#profileForm").addEventListener("input", () => renderProfileEstimates(collectProfileForm()));
$("#profileForm").addEventListener("change", () => renderProfileEstimates(collectProfileForm()));
$("#profileForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const entered = collectProfileForm();
  const updatedProfile = {
    ...entered,
    age: Number(entered.age),
    heightCm: Number(entered.heightCm),
    weightKg: Number(entered.weightKg),
  };
  const previousProfile = profile;
  profile = updatedProfile;
  if (!writeStoredValue("aurex-profile", JSON.stringify(profile))) {
    profile = previousProfile;
    fillProfileForm();
    return;
  }
  renderProfileEstimates(profile);
  updateSessionCalories();
  if (!$("#progressPage").hidden && statsTab === "goals") renderStats();
  showToast("Profile saved in this browser.");
});

exerciseSelect.addEventListener("change", () => {
  if (guidedSession) {
    showToast("End the current set before changing exercises.");
    const activeStep = guidedSession.steps[guidedSession.stepIndex];
    if (activeStep) exerciseSelect.value = activeStep.exerciseId;
    return;
  }
  selectExercise(exerciseSelect.value);
});

$("#resetButton").addEventListener("click", resetCounter);
$("#increaseButton").addEventListener("click", () => incrementRep());
$("#decreaseButton").addEventListener("click", decrementRep);
$("#confirmButton").addEventListener("click", addWorkoutRecord);
$("#holdTimerToggle").addEventListener("click", toggleHoldTimer);
$("#saveHoldButton").addEventListener("click", saveTimedHold);
$("#skipRestButton").addEventListener("click", () => {
  if (!guidedSession || guidedSession.phase !== "rest") return;
  guidedSession.stepIndex += 1;
  beginGuidedStep();
});
$("#addRestButton").addEventListener("click", () => {
  if (!guidedSession || guidedSession.phase !== "rest") return;
  guidedSession.restEndsAt += 15000;
  updateGuidedDisplay();
});
$("#stopGuidedButton").addEventListener("click", () => {
  stopGuidedSession();
  resetCounter();
  setExerciseMode();
});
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
$("#speechToggle").addEventListener("change", () => {
  const supported = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  if ($("#speechToggle").checked && !supported) {
    $("#speechToggle").checked = false;
    showToast("Spoken form cues are not supported in this browser.");
    return;
  }
  settings.speech = $("#speechToggle").checked;
  persistSettings();
  if (!settings.speech) window.speechSynthesis?.cancel();
});
$("#themeSelect").addEventListener("change", () => {
  settings.theme = $("#themeSelect").value;
  persistSettings();
  applyTheme();
});
$("#languageSelect").addEventListener("change", () => {
  settings.language = $("#languageSelect").value === "hi" ? "hi" : "en";
  persistSettings();
  translateDocument();
  if (!$("#progressPage").hidden) renderStats();
  if (!$("#plansPage").hidden) renderPlans();
});
$("#planGoalFilter").addEventListener("change", renderPlans);
$("#planTimeFilter").addEventListener("change", renderPlans);
$("#reminderToggle").addEventListener("change", () => setReminderEnabled($("#reminderToggle").checked));
$("#reminderTime").addEventListener("change", () => {
  settings.reminderTime = $("#reminderTime").value || "18:00";
  persistSettings();
});
$("#exportCsvButton").addEventListener("click", () => exportWorkoutHistory("csv"));
$("#exportJsonButton").addEventListener("click", () => exportWorkoutHistory("json"));
$("#installAppButton").addEventListener("click", promptInstall);
window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
  if (settings.theme === "system") applyTheme();
});
$("#clearDataButton").addEventListener("click", () => {
  if (!confirm("Clear saved workouts, goals, custom exercises, profile, and settings from this browser?")) return;
  stopGuidedSession(false);
  records = [];
  goals = { ...DEFAULT_GOALS };
  weeklyGoal = 5;
  profile = { ...DEFAULT_PROFILE };
  weeklySchedule = {};
  scheduleCompletions = {};
  statsTab = "today";
  settings = {
    quality: "full", delegate: "CPU", mirror: true, portrait: false, skeleton: true,
    sound: false, speech: false, cameraId: "", theme: "light", language: "en",
    reminderEnabled: false, reminderTime: "18:00", lastReminderDate: "",
  };
  customExercises.splice(0, customExercises.length);
  for (let index = EXERCISES.length - 1; index >= 0; index -= 1) {
    if (EXERCISES[index].custom) EXERCISES.splice(index, 1);
  }
  selectedExerciseId = "squat";
  sessionStartedAt = null;
  const savedRecords = saveRecords();
  const savedGoals = writeStoredValue("aurex-daily-goals", JSON.stringify(goals));
  const savedWeeklyGoal = writeStoredValue("aurex-weekly-goal", String(weeklyGoal));
  const removedProfile = removeStoredValue("aurex-profile");
  const removedExercises = removeStoredValue("aurex-custom-exercises");
  const removedSettings = removeStoredValue("aurex-settings");
  const removedSelection = removeStoredValue("aurex-exercise");
  const removedSchedule = removeStoredValue("aurex-weekly-schedule");
  const removedCompletions = removeStoredValue("aurex-schedule-completions");
  fillExerciseSelect();
  fillSettings();
  translateDocument();
  fillProfileForm();
  renderCustomExercises();
  resetCounter();
  if (!$("#progressPage").hidden) renderStats();
  if (savedRecords && savedGoals && savedWeeklyGoal && removedProfile && removedExercises &&
      removedSettings && removedSelection && removedSchedule && removedCompletions) {
    showToast("Local workout data, profile, and settings cleared.");
  }
});
$("#customExerciseForm").addEventListener("submit", addCustomExercise);

fillExerciseSelect();
fillSettings();
fillProfileForm();
renderCustomExercises();
updateSessionCalories();
setInterval(updateSessionCalories, 1000);
observeUiText();
translateDocument();
const pwaReady = setupPwa();
setInterval(checkWorkoutReminder, 15000);
checkWorkoutReminder();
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
pwaReady.then(() => startPoseTracker());
