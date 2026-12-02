
import React, { useState } from "react";

function KioskAttendance() {
  const [kioskId, setKioskId] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setMessage("");

    try {
      const response = await fetch("http://127.0.0.1:5000/kiosk/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kiosk_id: kioskId,
          password: password
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Kiosk login failed");
      }

      setToken(data.token);
      setPassword("");
      setMessage("Kiosk login successful!");
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{
      minHeight: "100vh",
      background: "#101827",
      color: "white",
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
      fontFamily: "Arial"
    }}>
      <div style={{
        width: "350px",
        padding: "30px",
        background: "#1e293b",
        borderRadius: "12px"
      }}>
        <h2>HRMS Attendance Kiosk</h2>

        {!token ? (
          <form onSubmit={handleLogin}>
            <input
              style={{ width: "100%", padding: "12px", marginBottom: "12px", boxSizing: "border-box" }}
              placeholder="Kiosk ID"
              value={kioskId}
              onChange={(e) => setKioskId(e.target.value)}
              required
            />

            <input
              style={{ width: "100%", padding: "12px", marginBottom: "12px", boxSizing: "border-box" }}
              type="password"
              placeholder="Kiosk Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />

            <button
              type="submit"
              disabled={loading}
              style={{ width: "100%", padding: "12px", cursor: "pointer" }}
            >
              {loading ? "Logging in..." : "Login to Kiosk"}
            </button>
          </form>
        ) : (
          <h3>Kiosk authenticated. Camera integration is next.</h3>
        )}

        <p>{message}</p>
      </div>
    </div>
  );
}

export default KioskAttendance;
