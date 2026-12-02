
import { useEffect, useState } from "react";
import "./BiometricMonitoring.css";

const API = "https://jhbmv8ff-5000.inc1.devtunnels.ms/biometric";

function BiometricMonitoring() {
  const [stats, setStats] = useState({});
  const [punches, setPunches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadData() {
    try {
      setLoading(true);

      const response = await fetch(`${API}/monitoring`, {
        credentials: "include"
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Unable to load monitoring data");
      }

      setStats(result.data?.statistics || {});
      setPunches(result.data?.punches || []);
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const cards = [
    ["Total Punches", stats.total, "total"],
    ["Processed", stats.processed, "processed"],
    ["Pending", stats.pending, "pending"],
    ["Ignored", stats.ignored, "ignored"],
    ["Unmapped", stats.unmapped, "unmapped"],
    ["Failed", stats.failed, "failed"]
  ];

  function formatDate(value) {
  if (!value) return "-";

  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    ? value
    : `${value.replace(" ", "T")}Z`;

  const date = new Date(normalized);

  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true
  });
}
  function statusClass(status) {
  switch ((status || "").toLowerCase()) {
    case "processed":
      return "status-processed";
    case "pending":
      return "status-pending";
    case "ignored":
      return "status-ignored";
    case "failed":
      return "status-failed";
    case "unmapped":
      return "status-unmapped";
    default:
      return "status-default";
  }
}

  return (
    <div className="bio-page">

      <div className="bio-header">
        <h2>Biometric Punch Monitoring</h2>
        <p>Monitor fingerprint attendance events.</p>
      </div>

      <button
        className="bio-refresh"
        onClick={loadData}
        disabled={loading}
      >
        {loading ? "Refreshing..." : "↻ Refresh"}
      </button>

      {error && (
        <div className="bio-error">{error}</div>
      )}

      {loading ? (
        <p>Loading biometric records...</p>
      ) : (
        <>
          <div className="bio-stats">
            {cards.map(([label, value, type]) => (
              <div className={`bio-stat-card ${type}`} key={label}>
                <h3>{value ?? 0}</h3>
                <p>{label}</p>
              </div>
            ))}
          </div>

          <div className="bio-panel">
            <h3>📋 Recent Punch Records</h3>

            <div className="bio-table-wrap">
              <table className="bio-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Device</th>
                    <th>Device User ID</th>
                    <th>Employee</th>
                    <th>Punch Time</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Error</th>
                  </tr>
                </thead>

                <tbody>
                  {punches.map(p => (
                    <tr key={p.id}>
                      <td>{p.id}</td>
                      <td>{p.device_code}</td>
                      <td>{p.device_user_id}</td>
                      <td>{p.username || "Unmapped"}</td>
                      <td>{formatDate(p.punch_time)}</td>
                      <td>{p.punch_type || "-"}</td>
                      <td>
                        <span className={`bio-status ${statusClass(p.processing_status)}`}>
                          {p.processing_status || "Unknown"}
                        </span>
                      </td>
                      <td>{p.error_message || "-"}</td>
                    </tr>
                  ))}

                  {punches.length === 0 && (
                    <tr>
                      <td colSpan="8">No punch records found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

    </div>
  );
}

export default BiometricMonitoring;
