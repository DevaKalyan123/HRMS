
import React, { useEffect, useRef, useState } from "react";

const API_BASE = import.meta.env.VITE_API_BASE_URL;

// Same liveness settings as UserDashboard.jsx
const RIGHT_EYE = [33, 160, 158, 133, 153, 144];
const LEFT_EYE = [362, 385, 387, 263, 373, 380];
const EAR_THRESHOLD = 0.22;
const BLINK_CONSEC = 2;
const BLINKS_NEEDED = 2;

const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
  397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

function euclidean(p1, p2) {
  return Math.sqrt((p1.x - p2.x) ** 2 + (p1.y - p2.y) ** 2);
}

function eyeAspectRatio(lm, indexes) {
  const [p1, p2, p3, p4, p5, p6] = indexes.map((i) => lm[i]);

  return (
    euclidean(p2, p6) + euclidean(p3, p5)
  ) / (2 * euclidean(p1, p4));
}

function isFaceAcceptable(lm) {
  const xs = FACE_OVAL.map((i) => lm[i].x);
  const faceWidth = Math.max(...xs) - Math.min(...xs);

  if (faceWidth < 0.15) return false;

  const centerX = (Math.max(...xs) + Math.min(...xs)) / 2;

  return centerX >= 0.2 && centerX <= 0.8;
}

function createLivenessState() {
  return {
    blinkCount: 0,
    closedFrames: 0,
    eyeWasOpen: true,
    completed: false,
  };
}

export default function KioskAttendance() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const faceMeshRef = useRef(null);
  const animationRef = useRef(null);
  const livenessRef = useRef(createLivenessState());
  const runningRef = useRef(false);
  const lastMessageRef = useRef("");
  const capturedFramesRef = useRef([]);
const lastCaptureTimeRef = useRef(0);

  const [kioskId, setKioskId] = useState("OFFICE_KIOSK_01");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [cameraOn, setCameraOn] = useState(false);
  const [loading, setLoading] = useState(false);
  const [scanComplete, setScanComplete] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("info");

  const showMessage = (msg, type = "info") => {
    if (lastMessageRef.current !== msg) {
      lastMessageRef.current = msg;
      setMessage(msg);
      setMessageType(type);
    }
  };

  const stopLiveness = () => {
    runningRef.current = false;

    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }

    if (faceMeshRef.current) {
      faceMeshRef.current.close();
      faceMeshRef.current = null;
    }
  };

  const stopCamera = () => {
    stopLiveness();

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    setCameraOn(false);
  };

    const markAttendance = async (images) => {
    setLoading(true);
    showMessage("Liveness passed. Identifying employee and marking attendance...", "info");

    try {
      const response = await fetch(`${API_BASE}/kiosk/mark_attendance`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ images }),
      });

      const data = await response.json();

      if (!response.ok || data.success === false) {
        throw new Error(data.message || "Attendance could not be marked.");
      }

      showMessage(
        data.message || "Attendance request processed successfully.",
        "success"
      );

      setScanComplete(true);
    } catch (error) {
      showMessage(error.message || "Unable to mark attendance.", "error");
      setScanComplete(true);
    } finally {
      setLoading(false);
    }
  };

  const beginLiveness = async () => {
    const video = videoRef.current;

    if (!video || !streamRef.current || !token) return;

    stopLiveness();

    if (typeof window.FaceMesh === "undefined") {
      showMessage(
        "MediaPipe is not loaded. Please check the FaceMesh script in index.html.",
        "error"
      );
      return;
    }

    livenessRef.current = createLivenessState();
    capturedFramesRef.current = [];
lastCaptureTimeRef.current = 0;
    lastMessageRef.current = "";
    setScanComplete(false);
    showMessage("Keep one face centered in the camera.", "info");

    const faceMesh = new window.FaceMesh({
      locateFile: (file) =>
        `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4/${file}`,
    });

    faceMeshRef.current = faceMesh;

    faceMesh.setOptions({
      maxNumFaces: 1,
      refineLandmarks: true,
      minDetectionConfidence: 0.7,
      minTrackingConfidence: 0.6,
    });

    faceMesh.onResults(async (results) => {
  const state = livenessRef.current;

  if (!runningRef.current || state.completed) return;

  const facesFound = results.multiFaceLandmarks
    ? results.multiFaceLandmarks.length
    : 0;

  if (facesFound === 0) {
    showMessage("Please look at the camera.", "warn");
    return;
  }

  if (facesFound > 1) {
    showMessage("Only one employee should stand before the camera.", "error");
    return;
  }

  const lm = results.multiFaceLandmarks[0];

  if (!isFaceAcceptable(lm)) {
    showMessage("Please move closer and center your face.", "warn");
    return;
  }

  const avgEAR =
    (eyeAspectRatio(lm, RIGHT_EYE) +
      eyeAspectRatio(lm, LEFT_EYE)) / 2;
      // Collect frames while eyes are open
if (avgEAR >= EAR_THRESHOLD) {
  const now = Date.now();

  if (now - lastCaptureTimeRef.current >= 100) {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    if (video && canvas && video.videoWidth > 0) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;

      const context = canvas.getContext("2d");

      if (context) {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);

        capturedFramesRef.current.push(
          canvas.toDataURL("image/jpeg", 0.85)
        );

        if (capturedFramesRef.current.length > 5) {
  capturedFramesRef.current.shift();
}

        lastCaptureTimeRef.current = now;
      }
    }
  }
}

  if (avgEAR < EAR_THRESHOLD) {
    state.closedFrames++;
    state.eyeWasOpen = false;
  } else {
    if (state.closedFrames >= BLINK_CONSEC && !state.eyeWasOpen) {
      state.blinkCount++;
      showMessage(
        `Blink detected: ${state.blinkCount}/${BLINKS_NEEDED}`,
        "info"
      );
    }

    state.closedFrames = 0;
    state.eyeWasOpen = true;
  }

  if (state.blinkCount < BLINKS_NEEDED) {
    showMessage(
      `Please blink ${BLINKS_NEEDED - state.blinkCount} more time(s).`,
      "info"
    );
    return;
  }

  
state.completed = true;
runningRef.current = false;

if (animationRef.current) {
  cancelAnimationFrame(animationRef.current);
  animationRef.current = null;
}

const canvas = canvasRef.current;

if (!canvas || !video || video.videoWidth === 0) {
  showMessage("Photo capture failed. Please try again.", "error");
  setScanComplete(true);
  return;
}

const context = canvas.getContext("2d");

if (!context) {
  showMessage("Unable to capture photo. Please try again.", "error");
  setScanComplete(true);
  return;
}

context.drawImage(video, 0, 0, canvas.width, canvas.height);

capturedFramesRef.current.push(
  canvas.toDataURL("image/jpeg", 0.85)
);

if (capturedFramesRef.current.length < 3) {
  showMessage("Please hold your face steady and try again.", "error");
  setScanComplete(true);
  return;
}

showMessage("Liveness passed. Marking attendance...", "info");

await markAttendance(capturedFramesRef.current.slice(-5));

});

    runningRef.current = true;

    const processFrame = async () => {
      if (!runningRef.current || !videoRef.current) return;

      try {
        if (
          videoRef.current.readyState >= 2 &&
          !videoRef.current.paused
        ) {
          await faceMesh.send({ image: videoRef.current });
        }
      } catch (error) {
        console.error("MediaPipe frame error:", error);
      }

      if (runningRef.current) {
        animationRef.current = requestAnimationFrame(processFrame);
      }
    };

    animationRef.current = requestAnimationFrame(processFrame);
  };

  const loginKiosk = async (event) => {
    event.preventDefault();
    setLoading(true);
    showMessage("Authenticating kiosk...", "info");

    try {
      const response = await fetch(`${API_BASE}/kiosk/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kiosk_id: kioskId,
          password,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Kiosk login failed.");
      }

      setToken(data.token);
      setPassword("");
      showMessage("Kiosk login successful. Start the camera.", "success");
    } catch (error) {
      showMessage(error.message || "Unable to connect to the server.", "error");
    } finally {
      setLoading(false);
    }
  };

  const startCamera = async () => {
    try {
      showMessage("Requesting camera access...", "info");

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      setCameraOn(true);

      // Wait until video dimensions are available
      if (videoRef.current.readyState < 2) {
        await new Promise((resolve) => {
          videoRef.current.onloadeddata = resolve;
        });
      }

      await beginLiveness();
    } catch (error) {
      console.error("Camera error:", error);
      showMessage("Camera access failed. Please allow camera permission.", "error");
    }
  };

  const readyForNextEmployee = async () => {
    if (loading) return;

    showMessage(
      "Ask the previous employee to step away before continuing.",
      "info"
    );

    await new Promise((resolve) => setTimeout(resolve, 2000));

    await beginLiveness();
  };

  const logoutKiosk = () => {
    stopCamera();
    setToken("");
    setPassword("");
    setScanComplete(false);
    showMessage("Kiosk logged out.", "info");
  };

  useEffect(() => {
    return () => {
      stopLiveness();

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const messageColors = {
    success: "#15803d",
    error: "#dc2626",
    info: "#2563eb",
    warn: "#b45309",
  };

  return (
    <div style={{ padding: "24px", maxWidth: "850px", margin: "0 auto" }}>
      <h2 style={{ marginBottom: "8px" }}>Kiosk Attendance</h2>

      <p style={{ color: "#64748b", marginBottom: "24px" }}>
        Common employee face recognition attendance
      </p>

      {!token ? (
        <form
          onSubmit={loginKiosk}
          style={{
            maxWidth: "420px",
            padding: "24px",
            border: "1px solid #e2e8f0",
            borderRadius: "12px",
          }}
        >
          <h3 style={{ marginTop: 0 }}>Kiosk Login</h3>

          <label style={{ display: "block", marginBottom: "6px" }}>
            Kiosk ID
          </label>

          <input
            value={kioskId}
            onChange={(e) => setKioskId(e.target.value)}
            required
            style={inputStyle}
          />

          <label style={{ display: "block", marginBottom: "6px" }}>
            Kiosk Password
          </label>

          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={inputStyle}
          />

          <button type="submit" disabled={loading} style={buttonStyle}>
            {loading ? "Logging in..." : "Login to Kiosk"}
          </button>
        </form>
      ) : (
        <div>
          <div
            style={{
              background: "#f8fafc",
              borderRadius: "12px",
              padding: "16px",
              marginBottom: "20px",
            }}
          >
            <strong>Kiosk authenticated</strong>
            <p style={{ marginBottom: 0, color: "#64748b" }}>
              Look at the camera and blink twice to mark attendance.
            </p>
          </div>

          <div
            style={{
              background: "#0f172a",
              borderRadius: "12px",
              padding: "12px",
              maxWidth: "640px",
            }}
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                width: "100%",
                display: "block",
                borderRadius: "8px",
                minHeight: "260px",
                objectFit: "cover",
              }}
            />
          </div>

          <canvas ref={canvasRef} style={{ display: "none" }} />

          <div
            style={{
              display: "flex",
              gap: "12px",
              marginTop: "16px",
              flexWrap: "wrap",
            }}
          >
            {!cameraOn ? (
              <button onClick={startCamera} disabled={loading} style={buttonStyle}>
                Start Camera
              </button>
            ) : (
              <>
                {scanComplete && (
                  <button
                    onClick={readyForNextEmployee}
                    disabled={loading}
                    style={buttonStyle}
                  >
                    Ready for Next Employee
                  </button>
                )}

                <button onClick={stopCamera} style={secondaryButtonStyle}>
                  Stop Camera
                </button>
              </>
            )}

            <button onClick={logoutKiosk} style={secondaryButtonStyle}>
              Logout Kiosk
            </button>
          </div>
        </div>
      )}

      {message && (
        <div
          role="status"
          style={{
            marginTop: "20px",
            padding: "14px",
            borderRadius: "8px",
            background: "#f8fafc",
            borderLeft: `4px solid ${messageColors[messageType]}`,
            color: messageColors[messageType],
            fontWeight: 600,
          }}
        >
          {message}
        </div>
      )}
    </div>
  );
}

const inputStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "12px",
  border: "1px solid #cbd5e1",
  borderRadius: "7px",
  marginBottom: "16px",
};

const buttonStyle = {
  padding: "12px 18px",
  background: "#2563eb",
  color: "#fff",
  border: "none",
  borderRadius: "7px",
  cursor: "pointer",
  fontWeight: 600,
};

const secondaryButtonStyle = {
  padding: "12px 18px",
  background: "#e2e8f0",
  color: "#1e293b",
  border: "none",
  borderRadius: "7px",
  cursor: "pointer",
  fontWeight: 600,
};
