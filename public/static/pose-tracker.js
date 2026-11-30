const RUNTIME_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";
const DETECTOR_URL = "/models/yolox_nano_8xb8-300e_humanart-40f6f0d0.onnx";
const POSE_MODELS = {
  lite: "/models/rtmpose-t_simcc-body7_pt-body7_420e-256x192-026a1439_20230504.onnx",
  full: "/models/rtmpose-s_simcc-body7_pt-body7_420e-256x192-acd4a1ef_20230504.onnx",
  heavy: "/models/rtmpose-m_simcc-body7_pt-body7_420e-256x192-e48f03d0_20230504.onnx",
};

async function fetchModelBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load pose model ${url}: ${response.status}`);
  return response.arrayBuffer();
}

const DETECTOR_SIZE = 416;
const POSE_WIDTH = 192;
const POSE_HEIGHT = 256;
const RGB_MEAN = [123.675, 116.28, 103.53];
const RGB_STD = [58.395, 57.12, 57.375];

export class PoseTracker {
  constructor(quality, delegate) {
    this.quality = quality;
    this.delegate = delegate;
    this.detector = null;
    this.pose = null;
    this.canvas = document.createElement("canvas");
    this.context = this.canvas.getContext("2d", { willReadFrequently: true });
    this.cropCanvas = document.createElement("canvas");
    this.cropCanvas.width = POSE_WIDTH;
    this.cropCanvas.height = POSE_HEIGHT;
    this.cropContext = this.cropCanvas.getContext("2d", { willReadFrequently: true });
  }

  async load() {
    if (this.delegate === "GPU" && !navigator.gpu) {
      throw new Error("WebGPU is not available in this browser. Select CPU to continue.");
    }

    const runtimeFile = this.delegate === "GPU" ? "ort.webgpu.min.mjs" : "ort.min.mjs";
    this.runtime = await import(`${RUNTIME_BASE}${runtimeFile}`);
    this.runtime.env.wasm.wasmPaths = RUNTIME_BASE;
    this.runtime.env.wasm.numThreads = 1;
    const providers = this.delegate === "GPU" ? ["webgpu", "wasm"] : ["wasm"];

    try {
      const [detectorModel, poseModel] = await Promise.all([
        fetchModelBytes(DETECTOR_URL),
        fetchModelBytes(POSE_MODELS[this.quality]),
      ]);
      this.detector = await this.runtime.InferenceSession.create(detectorModel, {
        executionProviders: providers,
        graphOptimizationLevel: "all",
      });
      this.pose = await this.runtime.InferenceSession.create(poseModel, {
        executionProviders: providers,
        graphOptimizationLevel: "all",
      });
    } catch (error) {
      await this.dispose();
      throw error;
    }
  }

  async dispose() {
    const sessions = [this.detector, this.pose];
    this.detector = null;
    this.pose = null;
    await Promise.all(sessions.filter(Boolean).map((session) => session.release()));
  }

  async estimate(video) {
    if (!this.detector || !this.pose || !video.videoWidth || !video.videoHeight) return null;

    const width = video.videoWidth;
    const height = video.videoHeight;
    const ratio = Math.min(DETECTOR_SIZE / height, DETECTOR_SIZE / width);
    const resizedWidth = Math.floor(width * ratio);
    const resizedHeight = Math.floor(height * ratio);
    this.canvas.width = DETECTOR_SIZE;
    this.canvas.height = DETECTOR_SIZE;
    this.context.fillStyle = "rgb(114, 114, 114)";
    this.context.fillRect(0, 0, DETECTOR_SIZE, DETECTOR_SIZE);
    this.context.drawImage(video, 0, 0, resizedWidth, resizedHeight);

    const detectorTensor = new this.runtime.Tensor(
      "float32",
      this.toNchw(this.context.getImageData(0, 0, DETECTOR_SIZE, DETECTOR_SIZE), DETECTOR_SIZE, DETECTOR_SIZE, false),
      [1, 3, DETECTOR_SIZE, DETECTOR_SIZE],
    );
    let detections;
    let output;
    try {
      output = await this.detector.run({ [this.detector.inputNames[0]]: detectorTensor });
      detections = this.selectDetection(output, ratio, width, height);
    } finally {
      if (output) {
        for (const tensor of Object.values(output)) tensor.dispose();
      }
      detectorTensor.dispose();
    }
    if (!detections) return null;

    const boxWidth = detections[2] - detections[0];
    const boxHeight = detections[3] - detections[1];
    const centerX = (detections[0] + detections[2]) / 2;
    const centerY = (detections[1] + detections[3]) / 2;
    let cropWidth = boxWidth * 1.25;
    let cropHeight = boxHeight * 1.25;
    const aspectRatio = POSE_WIDTH / POSE_HEIGHT;
    if (cropWidth > cropHeight * aspectRatio) cropHeight = cropWidth / aspectRatio;
    else cropWidth = cropHeight * aspectRatio;

    this.cropContext.setTransform(
      POSE_WIDTH / cropWidth,
      0,
      0,
      POSE_HEIGHT / cropHeight,
      POSE_WIDTH / 2 - centerX * POSE_WIDTH / cropWidth,
      POSE_HEIGHT / 2 - centerY * POSE_HEIGHT / cropHeight,
    );
    this.cropContext.fillStyle = "black";
    this.cropContext.fillRect(0, 0, width, height);
    this.cropContext.drawImage(video, 0, 0, width, height);
    this.cropContext.setTransform(1, 0, 0, 1, 0, 0);

    const poseTensor = new this.runtime.Tensor(
      "float32",
      this.toNchw(this.cropContext.getImageData(0, 0, POSE_WIDTH, POSE_HEIGHT), POSE_WIDTH, POSE_HEIGHT, true),
      [1, 3, POSE_HEIGHT, POSE_WIDTH],
    );
    let poseOutput;
    try {
      poseOutput = await this.pose.run({ [this.pose.inputNames[0]]: poseTensor });
      const keypoints = this.decodePose(poseOutput, centerX, centerY, cropWidth, cropHeight, width, height);
      return keypoints;
    } finally {
      if (poseOutput) {
        for (const tensor of Object.values(poseOutput)) tensor.dispose();
      }
      poseTensor.dispose();
    }
  }

  toNchw(image, width, height, normalize) {
    const pixels = image.data;
    const planeSize = width * height;
    const values = new Float32Array(planeSize * 3);
    for (let pixel = 0; pixel < planeSize; pixel += 1) {
      const source = pixel * 4;
      const blue = pixels[source + 2];
      const green = pixels[source + 1];
      const red = pixels[source];
      if (normalize) {
        values[pixel] = (blue - RGB_MEAN[0]) / RGB_STD[0];
        values[planeSize + pixel] = (green - RGB_MEAN[1]) / RGB_STD[1];
        values[planeSize * 2 + pixel] = (red - RGB_MEAN[2]) / RGB_STD[2];
      } else {
        values[pixel] = blue;
        values[planeSize + pixel] = green;
        values[planeSize * 2 + pixel] = red;
      }
    }
    return values;
  }

  selectDetection(output, ratio, width, height) {
    const detections = output[this.detector.outputNames[0]].data;
    let best = null;
    for (let index = 0; index < detections.length; index += 5) {
      const score = detections[index + 4];
      if (score <= 0.3 || (best && score <= best[4])) continue;
      const x1 = Math.max(0, Math.min(width, detections[index] / ratio));
      const y1 = Math.max(0, Math.min(height, detections[index + 1] / ratio));
      const x2 = Math.max(0, Math.min(width, detections[index + 2] / ratio));
      const y2 = Math.max(0, Math.min(height, detections[index + 3] / ratio));
      if (x2 > x1 && y2 > y1) best = [x1, y1, x2, y2, score];
    }
    return best;
  }

  decodePose(output, centerX, centerY, cropWidth, cropHeight, width, height) {
    const simccX = output[this.pose.outputNames[0]].data;
    const simccY = output[this.pose.outputNames[1]].data;
    const keypointCount = output[this.pose.outputNames[0]].dims[1];
    const xSize = output[this.pose.outputNames[0]].dims[2];
    const ySize = output[this.pose.outputNames[1]].dims[2];
    const keypoints = [];

    for (let keypoint = 0; keypoint < keypointCount; keypoint += 1) {
      let xIndex = 0;
      let yIndex = 0;
      let xScore = -Infinity;
      let yScore = -Infinity;
      const xOffset = keypoint * xSize;
      const yOffset = keypoint * ySize;
      for (let index = 0; index < xSize; index += 1) {
        if (simccX[xOffset + index] > xScore) {
          xScore = simccX[xOffset + index];
          xIndex = index;
        }
      }
      for (let index = 0; index < ySize; index += 1) {
        if (simccY[yOffset + index] > yScore) {
          yScore = simccY[yOffset + index];
          yIndex = index;
        }
      }
      const confidence = (xScore + yScore) / 2;
      keypoints.push({
        x: (centerX - cropWidth / 2 + (xIndex / 2) * cropWidth / POSE_WIDTH) / width,
        y: (centerY - cropHeight / 2 + (yIndex / 2) * cropHeight / POSE_HEIGHT) / height,
        visibility: confidence > 0.5 ? confidence : 0,
      });
    }
    return keypoints;
  }
}
