
const $ = id => document.getElementById(id);

const video = $("video");
const canvas = $("overlay");
const ctx = canvas.getContext("2d");

let detector = null;
let loading = false;
let running = false;
let paused = false;
let animationId = null;
let lastProcessTime = 0;

let frames = 0;
let detections = 0;
let poseSamples = [];
let movementSamples = [];
let shotEvents = [];
let previous = null;
let lastEventTime = -10;
let reportReady = false;

// ADVANCED PLAYER TRACKING
let trackingTrail = [];
let lastTrackPoint = null;
let smoothedCenter = null;


// ---------------- BASIC HELPERS ----------------

function status(message) {
  $("status").textContent = message.toUpperCase();
  $("summaryStatus").textContent = message;
}

function say(id, message) {
  $(id).textContent = message;
}

function getPoints(pose) {
  const result = {};

  for (const p of pose.keypoints) {
    if (p.score >= 0.25) {
      result[p.name] = {
        x: p.x,
        y: p.y,
        score: p.score
      };
    }
  }

  return result;
}

function mid(a, b) {
  if (!a || !b) return null;

  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2
  };
}

function dist(a, b) {
  if (!a || !b) return 0;

  return Math.hypot(
    a.x - b.x,
    a.y - b.y
  );
}

function average(values) {
  return values.length
    ? values.reduce((a, b) => a + b, 0) / values.length
    : 0;
}

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}


// ---------------- SKELETON DRAWING ----------------

function drawSkeleton(pose) {
  const k = getPoints(pose);

  const lines = [
    ["left_shoulder", "right_shoulder"],
    ["left_shoulder", "left_elbow"],
    ["left_elbow", "left_wrist"],
    ["right_shoulder", "right_elbow"],
    ["right_elbow", "right_wrist"],
    ["left_shoulder", "left_hip"],
    ["right_shoulder", "right_hip"],
    ["left_hip", "right_hip"],
    ["left_hip", "left_knee"],
    ["left_knee", "left_ankle"],
    ["right_hip", "right_knee"],
    ["right_knee", "right_ankle"]
  ];

  ctx.lineWidth = Math.max(2, canvas.width / 250);
  ctx.strokeStyle = "#00ff9d";
  ctx.fillStyle = "#ffdc45";

  for (const [a, b] of lines) {
    if (!k[a] || !k[b]) continue;

    ctx.beginPath();
    ctx.moveTo(k[a].x, k[a].y);
    ctx.lineTo(k[b].x, k[b].y);
    ctx.stroke();
  }

  for (const p of Object.values(k)) {
    ctx.beginPath();
    ctx.arc(
      p.x,
      p.y,
      Math.max(3, canvas.width / 180),
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
}


// ---------------- ADVANCED PLAYER TRACKER ----------------

function drawAdvancedTracker(pose, time) {
  const k = getPoints(pose);

  const shoulders = mid(
    k.left_shoulder,
    k.right_shoulder
  );

  const hips = mid(
    k.left_hip,
    k.right_hip
  );

  if (!shoulders || !hips) return;

  // Calculate the centre of the batsman's torso.
  const rawCenter = mid(shoulders, hips);

  // Smooth the tracking point to reduce shaking.
  if (!smoothedCenter) {
    smoothedCenter = {
      x: rawCenter.x,
      y: rawCenter.y
    };
  } else {
    const smoothing = 0.35;

    smoothedCenter.x +=
      (rawCenter.x - smoothedCenter.x) * smoothing;

    smoothedCenter.y +=
      (rawCenter.y - smoothedCenter.y) * smoothing;
  }

  const center = {
    x: smoothedCenter.x,
    y: smoothedCenter.y
  };

  // Store the movement trail.
  trackingTrail.push({
    x: center.x,
    y: center.y,
    time: time
  });

  // Keep only the recent 2.5 seconds.
  trackingTrail = trackingTrail.filter(
    p => time - p.time <= 2.5
  );

  // Draw fading movement trail.
  for (let i = 1; i < trackingTrail.length; i++) {
    const a = trackingTrail[i - 1];
    const b = trackingTrail[i];

    const opacity = i / trackingTrail.length;

    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);

    ctx.strokeStyle =
      `rgba(0,255,157,${opacity * 0.85})`;

    ctx.lineWidth = 3 + opacity * 2;
    ctx.lineCap = "round";
    ctx.stroke();
  }

  // Draw direction indicator.
  if (lastTrackPoint) {
    const dx = center.x - lastTrackPoint.x;
    const dy = center.y - lastTrackPoint.y;
    const distance = Math.hypot(dx, dy);

    if (distance > 2) {
      const ux = dx / distance;
      const uy = dy / distance;

      const arrowLength = 38;

      const endX = center.x + ux * arrowLength;
      const endY = center.y + uy * arrowLength;

      ctx.beginPath();
      ctx.moveTo(center.x, center.y);
      ctx.lineTo(endX, endY);

      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Arrow head
      const angle = Math.atan2(uy, ux);
      const headLength = 10;

      ctx.beginPath();
      ctx.moveTo(endX, endY);

      ctx.lineTo(
        endX - headLength * Math.cos(angle - Math.PI / 6),
        endY - headLength * Math.sin(angle - Math.PI / 6)
      );

      ctx.moveTo(endX, endY);

      ctx.lineTo(
        endX - headLength * Math.cos(angle + Math.PI / 6),
        endY - headLength * Math.sin(angle + Math.PI / 6)
      );

      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  // Outer tracking circle.
  ctx.beginPath();
  ctx.arc(center.x, center.y, 23, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(0,255,157,0.45)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Inner tracking circle.
  ctx.beginPath();
  ctx.arc(center.x, center.y, 15, 0, Math.PI * 2);
  ctx.strokeStyle = "#00ff9d";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Glowing centre point.
  ctx.save();

  ctx.shadowColor = "#00ff9d";
  ctx.shadowBlur = 20;

  ctx.beginPath();
  ctx.arc(center.x, center.y, 7, 0, Math.PI * 2);
  ctx.fillStyle = "#00ff9d";
  ctx.fill();

  ctx.restore();

  // Remember the previous point for direction calculation.
  lastTrackPoint = {
    x: center.x,
    y: center.y,
    time: time
  };
}


// ---------------- TECHNIQUE ANALYSIS ----------------

function measurePose(pose, time) {
  const k = getPoints(pose);

  const shoulders = mid(
    k.left_shoulder,
    k.right_shoulder
  );

  const hips = mid(
    k.left_hip,
    k.right_hip
  );

  const ankles = mid(
    k.left_ankle,
    k.right_ankle
  );

  const wrists = mid(
    k.left_wrist,
    k.right_wrist
  );

  if (!hips || !shoulders) return;

  const torsoSize = Math.max(20, dist(shoulders, hips));
  const head = k.nose || shoulders;

  let bodyMotion = 0;
  let footMotion = 0;
  let wristMotion = 0;
  let headMotion = 0;

  if (previous) {
    bodyMotion = dist(hips, previous.hips) / torsoSize;
    headMotion = dist(head, previous.head) / torsoSize;

    if (ankles && previous.ankles) {
      footMotion = dist(ankles, previous.ankles) / torsoSize;
    }

    if (wrists && previous.wrists) {
      wristMotion = dist(wrists, previous.wrists) / torsoSize;
    }
  }

  movementSamples.push({
    time,
    bodyMotion,
    footMotion,
    wristMotion,
    headMotion
  });

  poseSamples.push({
    balance: calculateBalance(k, torsoSize),
    head: calculateHead(k, torsoSize),
    alignment: calculateAlignment(k),
    footwork: calculateFootwork(k, torsoSize),
    follow: calculateFollow(k, torsoSize)
  });

  previous = {
    hips,
    head,
    ankles,
    wrists,
    torsoSize
  };

  detectPossibleShot(wristMotion, time);
}

function calculateBalance(k, torso) {
  const hips = mid(k.left_hip, k.right_hip);
  const feet = mid(k.left_ankle, k.right_ankle);

  if (!hips || !feet) return 55;

  const ratio = dist(hips, feet) / torso;

  return clamp(100 - Math.abs(ratio - 2.0) * 18);
}

function calculateHead(k, torso) {
  if (!k.nose) return 55;

  const shoulders = mid(
    k.left_shoulder,
    k.right_shoulder
  );

  if (!shoulders) return 55;

  return clamp(
    100 - dist(k.nose, shoulders) / torso * 20
  );
}

function calculateAlignment(k) {
  if (!k.left_shoulder || !k.right_shoulder) return 55;

  const difference = Math.abs(
    k.left_shoulder.y - k.right_shoulder.y
  );

  return clamp(
    100 - difference / canvas.height * 250
  );
}

function calculateFootwork(k, torso) {
  if (!k.left_ankle || !k.right_ankle) return 55;

  const separation =
    dist(k.left_ankle, k.right_ankle) / torso;

  return clamp(55 + separation * 12);
}

function calculateFollow(k, torso) {
  if (!k.left_wrist || !k.right_wrist) return 55;

  const separation =
    dist(k.left_wrist, k.right_wrist) / torso;

  return clamp(45 + separation * 15);
}


// ---------------- POSSIBLE SHOT DETECTION ----------------

function detectPossibleShot(wristMotion, time) {
  if (wristMotion < 0.12 || time - lastEventTime < 1.2) {
    return;
  }

  const recent = movementSamples.slice(-4);

  if (recent.length < 2) return;

  const movement = average(
    recent.map(x => x.wristMotion)
  );

  if (movement < 0.16) return;

  shotEvents.push({
    time: time.toFixed(2),
    name: "Possible batting swing movement"
  });

  lastEventTime = time;
}


// ---------------- SCORE CALCULATION ----------------

function getScores() {
  if (!poseSamples.length) return null;

  const keys = [
    "balance",
    "head",
    "alignment",
    "footwork",
    "follow"
  ];

  const result = {};

  for (const key of keys) {
    result[key] = Math.round(
      average(poseSamples.map(p => p[key]))
    );
  }

  result.total = Math.round(
    result.balance * 0.25 +
    result.head * 0.20 +
    result.alignment * 0.20 +
    result.footwork * 0.20 +
    result.follow * 0.15
  );

  return result;
}


// ---------------- DASHBOARD AND COACH FEEDBACK ----------------

function renderScores() {
  const s = getScores();

  if (!s) return;

  $("totalScore").innerHTML =
    `${s.total}<small>/100</small>`;

  $("scoreLabel").textContent =
    s.total >= 85 ? "Strong estimated technique" :
    s.total >= 70 ? "Good estimated technique" :
    s.total >= 50 ? "Technique needs improvement" :
    "More practice recommended";

  const labels = [
    ["Balance", s.balance],
    ["Head stability", s.head],
    ["Shoulder alignment", s.alignment],
    ["Footwork proxy", s.footwork],
    ["Follow-through proxy", s.follow]
  ];

  $("scoreRows").innerHTML = labels.map(([name, value]) => `
    <div class="score-row">
      <span>${name}</span>
      <div class="bar">
        <div class="bar-fill" style="width:${value}%"></div>
      </div>
      <strong>${value}</strong>
    </div>
  `).join("");

  const movement = average(
    movementSamples.map(x => x.bodyMotion)
  );

  const feet = average(
    movementSamples.map(x => x.footMotion)
  );

  const head = average(
    movementSamples.map(x => x.headMotion)
  );

  const swing = average(
    movementSamples.map(x => x.wristMotion)
  );

  say(
    "bodyMovement",
    movement < 0.04 ? "Low" :
    movement < 0.12 ? "Moderate" : "High"
  );

  say(
    "footMovement",
    feet < 0.04 ? "Low" :
    feet < 0.12 ? "Moderate" : "High"
  );

  say(
    "headMovement",
    head < 0.04 ? "Stable" :
    head < 0.12 ? "Moderate" : "High"
  );

  say(
    "swingMovement",
    swing < 0.04 ? "Low" :
    swing < 0.12 ? "Moderate" : "High"
  );

  say(
    "movementAnalysis",
    `Body movement: ${movement < 0.04 ? "Low" : movement < 0.12 ? "Moderate" : "High"}.\n` +
    `Foot movement: ${feet < 0.04 ? "Limited" : feet < 0.12 ? "Moderate" : "Active"}.\n` +
    `Head movement: ${head < 0.04 ? "Relatively stable" : "Noticeable movement detected"}.\n` +
    `Wrist movement: ${swing < 0.04 ? "Limited swing activity" : "Swing activity detected"}.`
  );

  say(
    "shotType",
    shotEvents.length
      ? "Possible swing movements detected. These are not confirmed shot types."
      : "No clear swing movement detected in the analysed frames."
  );

  say(
    "events",
    shotEvents.length
      ? shotEvents.map((e, i) =>
          `${i + 1}. ${e.name} — ${e.time}s`
        ).join("\n")
      : "No possible swing events detected."
  );

  const feedback = [];

  if (s.balance < 65)
    feedback.push("Practise maintaining a stable base while playing shots.");
  else
    feedback.push("Your estimated body balance is reasonably consistent.");

  if (s.head < 65)
    feedback.push("Work on keeping your head steady and aligned.");
  else
    feedback.push("Your estimated head position is relatively consistent.");

  if (s.alignment < 65)
    feedback.push("Practise maintaining balanced shoulder alignment.");
  else
    feedback.push("Your shoulder alignment appears reasonably consistent.");

  if (s.footwork < 65)
    feedback.push("Practise moving your feet with control and purpose.");
  else
    feedback.push("Your foot spacing appears reasonably consistent.");

  if (s.follow < 65)
    feedback.push("Practise a controlled, balanced follow-through.");
  else
    feedback.push("Your wrist positions show some separation during the movement.");

  say("feedback", feedback.join("\n"));

  reportReady = true;
}


// ---------------- AI MODEL ----------------

async function loadModel() {
  if (detector) return;

  if (loading) {
    throw new Error("The AI model is already loading.");
  }

  loading = true;
  status("Loading AI model");

  try {
    if (!window.tf || !window.poseDetection) {
      throw new Error(
        "AI libraries not loaded. Check External Resources."
      );
    }

    await tf.ready();

    detector = await poseDetection.createDetector(
      poseDetection.SupportedModels.MoveNet,
      {
        modelType:
          poseDetection.movenet.modelType.SINGLEPOSE_LIGHTNING
      }
    );

  } finally {
    loading = false;
  }
}


// ---------------- VIDEO PROCESSING ----------------

async function processVideoFrame() {
  if (!running || paused) return;

  if (video.ended) {
    finishAnalysis();
    return;
  }

  if (video.readyState >= 2) {
    try {
      const now = performance.now();

      // Process approximately 10 frames per second.
      if (now - lastProcessTime >= 100) {
        lastProcessTime = now;

        const poses = await detector.estimatePoses(video);

        frames++;

        ctx.clearRect(
          0,
          0,
          canvas.width,
          canvas.height
        );

        if (poses.length && poses[0].score > 0.15) {
          detections++;

          drawSkeleton(poses[0]);

          // Advanced tracking overlay.
          drawAdvancedTracker(
            poses[0],
            video.currentTime
          );

          measurePose(
            poses[0],
            video.currentTime
          );

          renderScores();
        }

        say("frames", frames);
        say("detections", detections);
        say("duration", video.duration.toFixed(1) + " sec");
      }

    } catch (error) {
      console.error(error);

      running = false;
      video.pause();

      status("Analysis error: " + error.message);
      return;
    }
  }

  if (running && !paused) {
    animationId = requestAnimationFrame(processVideoFrame);
  }
}


// ---------------- START ANALYSIS ----------------

async function startAnalysis() {
  if (!video.src || !video.videoWidth) {
    alert("Upload a video and wait for it to load first.");
    return;
  }

  try {
    $("startBtn").disabled = true;

    if (!detector) {
      await loadModel();
    }

    resetData();

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    video.currentTime = 0;
    video.playbackRate = 1;

    running = true;
    paused = false;

    status("Analysing video");

    $("selectionText").textContent =
      "Automatically tracking the main visible person.";

    await video.play();

    processVideoFrame();

  } catch (error) {
    console.error(error);

    status("Could not start: " + error.message);

    alert(
      "Could not start analysis: " + error.message
    );

  } finally {
    $("startBtn").disabled = false;
  }
}


// ---------------- RESET ----------------

function resetData() {
  cancelAnimationFrame(animationId);

  frames = 0;
  detections = 0;

  poseSamples = [];
  movementSamples = [];
  shotEvents = [];

  previous = null;
  lastEventTime = -10;
  lastProcessTime = 0;
  reportReady = false;

  // Reset advanced tracking.
  trackingTrail = [];
  lastTrackPoint = null;
  smoothedCenter = null;

  ctx.clearRect(
    0,
    0,
    canvas.width,
    canvas.height
  );

  $("totalScore").innerHTML = '--<small>/100</small>';

  $("scoreLabel").textContent =
    "Waiting for analysis";

  $("scoreRows").innerHTML =
    '<p class="muted">Analysis has not started.</p>';

  [
    "bodyMovement",
    "footMovement",
    "headMovement",
    "swingMovement"
  ].forEach(id => say(id, "--"));

  say("movementAnalysis", "Movement analysis will appear here.");
  say("shotType", "Waiting for video analysis.");
  say("events", "No events analysed yet.");
  say("feedback", "Your coaching feedback will appear here.");

  say("frames", "0");
  say("detections", "0");
  say("duration", "--");
  say("summaryStatus", "Waiting");
}


// ---------------- PAUSE AND RESUME ----------------

function pauseAnalysis() {
  if (!running) return;

  paused = !paused;

  if (paused) {
    video.pause();

    cancelAnimationFrame(animationId);

    $("pauseBtn").textContent = "▶ Resume";

    status("Paused");

  } else {
    video.play();

    $("pauseBtn").textContent = "Ⅱ Pause";

    status("Analysing video");

    processVideoFrame();
  }
}


// ---------------- FINISH ANALYSIS ----------------

function finishAnalysis() {
  if (!running) return;

  running = false;
  paused = false;

  cancelAnimationFrame(animationId);

  video.pause();

  renderScores();

  status("Analysis complete");

  say("summaryStatus", "Complete");
  say("frames", frames);
  say("detections", detections);

  if (!detections) {
    status("No person detected");

    say(
      "feedback",
      "No clear person pose was detected. Try a brighter video with the full batsman visible."
    );
  }
}


// ---------------- DOWNLOAD REPORT ----------------

function downloadReport() {
  if (!reportReady) {
    alert(
      "Please analyse a video before downloading the report."
    );
    return;
  }

  const s = getScores();

  const report = [
    "PITCHVISION AI - BATTING ANALYSIS",
    "=================================",
    "",
    "Overall technique estimate: " + s.total + "/100",
    "Balance: " + s.balance + "/100",
    "Head stability: " + s.head + "/100",
    "Alignment: " + s.alignment + "/100",
    "Footwork proxy: " + s.footwork + "/100",
    "Follow-through proxy: " + s.follow + "/100",
    "",
    "Frames processed: " + frames,
    "Pose detections: " + detections,
    "Duration: " + video.duration.toFixed(2) + " seconds",
    "",
    "MOVEMENT ANALYSIS",
    $("movementAnalysis").textContent,
    "",
    "POSSIBLE SWING EVENTS",
    $("events").textContent,
    "",
    "COACHING FEEDBACK",
    $("feedback").textContent,
    "",
    "Disclaimer: This is an experimental pose-based estimate, not a validated cricket coaching assessment."
  ].join("\n");

  const blob = new Blob(
    [report],
    { type: "text/plain" }
  );

  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;
  link.download = "PITCHVISION_AI_Report.txt";

  link.click();

  URL.revokeObjectURL(url);
}


// ---------------- VIDEO UPLOAD ----------------

$("videoFile").addEventListener("change", event => {
  const file = event.target.files[0];

  if (!file) return;

  running = false;
  paused = false;

  video.pause();

  video.src = URL.createObjectURL(file);
  video.load();

  $("videoPlaceholder").style.display = "none";

  video.onloadedmetadata = () => {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    resetData();

    status("Video ready");

    say(
      "duration",
      video.duration.toFixed(2) + " sec"
    );
  };

  video.onerror = () => {
    status("Video could not be loaded");
  };
});


// ---------------- BUTTON EVENTS ----------------

$("startBtn").addEventListener(
  "click",
  startAnalysis
);

$("pauseBtn").addEventListener(
  "click",
  pauseAnalysis
);

$("resetBtn").addEventListener("click", () => {
  running = false;
  paused = false;

  cancelAnimationFrame(animationId);

  video.pause();
  video.currentTime = 0;

  resetData();

  status("Ready");
});

$("slowBtn").addEventListener("click", () => {
  video.playbackRate = 0.5;
});

$("normalBtn").addEventListener("click", () => {
  video.playbackRate = 1;
});

$("reportBtn").addEventListener(
  "click",
  downloadReport
);

video.addEventListener(
  "ended",
  finishAnalysis
);


// ---------------- LOAD AI MODEL ----------------

loadModel().then(() => {
  status("AI model ready");

}).catch(error => {
  console.error(error);

  status("Model loading failed");

  say("feedback", error.message);
});
