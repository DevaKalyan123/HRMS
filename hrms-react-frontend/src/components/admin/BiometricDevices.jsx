
import { useEffect, useState } from "react";
import "./BiometricDevices.css";

const API = "https://jhbmv8ff-5000.inc1.devtunnels.ms/biometric";

function BiometricDevices() {
  const [users, setUsers] = useState([]);
  const [mappings, setMappings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");

  const [form, setForm] = useState({
    device_code: "ESSL_X2008",
    device_user_id: "",
    user_id: ""
  });

  useEffect(() => {
    loadMappings();
  }, []);

  async function loadMappings() {
    setLoading(true);

    try {
      const response = await fetch(`${API}/mappings`, {
        credentials: "include"
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Unable to load mappings");
      }

      setUsers(data.data?.users || []);
      setMappings(data.data?.mappings || []);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  }

  async function saveMapping(event) {
    event.preventDefault();
    setMessage("");

    try {
      const response = await fetch(`${API}/mappings`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form)
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Mapping failed");
      }

      setMessage("Employee mapping saved successfully!");

      setForm({
        ...form,
        device_user_id: "",
        user_id: ""
      });

      loadMappings();
    } catch (error) {
      setMessage(error.message);
    }
  }

  return (
    <div className="bio-page">

      <div className="bio-header">
        <h2>Biometric Device Management</h2>
        <p>Manage eSSL fingerprint device employee mappings.</p>
      </div>

      <div className="bio-panel">
        <h3>➕ Register Employee Mapping</h3>

        <form className="bio-form" onSubmit={saveMapping}>

          <label>Device Code</label>
          <input
            value={form.device_code}
            onChange={e => setForm({
              ...form,
              device_code: e.target.value
            })}
            required
          />

          <label>Device User ID</label>
          <input
            value={form.device_user_id}
            onChange={e => setForm({
              ...form,
              device_user_id: e.target.value
            })}
            required
            placeholder="Enter device employee ID"
          />

          <label>Select HRMS Employee</label>
          <select
            value={form.user_id}
            onChange={e => setForm({
              ...form,
              user_id: e.target.value
            })}
            required
          >
            <option value="">Select employee</option>

            {users.map(user => (
              <option key={user.id} value={user.id}>
                {user.username} (ID: {user.id})
              </option>
            ))}
          </select>

          <button
            type="submit"
            className="bio-btn"
            disabled={loading}
          >
            Save Mapping
          </button>
        </form>

        {message && (
          <div className="bio-message">{message}</div>
        )}
      </div>

      <div className="bio-panel">
        <h3>👥 Registered Employee Mappings</h3>

        {loading ? (
          <p>Loading mappings...</p>
        ) : (
          <div className="bio-table-wrap">
            <table className="bio-table">
              <thead>
                <tr>
                  <th>Device Code</th>
                  <th>Device User ID</th>
                  <th>HRMS Employee</th>
                  <th>HRMS ID</th>
                  <th>Status</th>
                </tr>
              </thead>

              <tbody>
                {mappings.map(item => (
                  <tr key={item.id}>
                    <td>{item.device_code}</td>
                    <td>{item.device_user_id}</td>
                    <td>{item.username}</td>
                    <td>{item.user_id}</td>
                    <td>
                      <span className={`bio-status ${
                        item.is_active ? "bio-active" : "bio-inactive"
                      }`}>
                        {item.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                  </tr>
                ))}

                {mappings.length === 0 && (
                  <tr>
                    <td colSpan="5">No employee mappings found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </div>
  );
}

export default BiometricDevices;
