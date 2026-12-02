import {
  useMemo,
  useState,
} from "react";

import {
  updateAttendanceStatus,
} from "../../services/adminService";

import "../../styles/admin/attendance.css";

function AttendanceModule({
  attendance: attendanceData = [],
}) {
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const [attendanceView, setAttendanceView] =
    useState("yearly");

  const [updatingId, setUpdatingId] =
    useState(null);


  const parseAttendanceDate = (value) => {
    if (!value) return null;

    const match = String(value).match(
      /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s([A-Za-z]{3})\s(\d{4})\s(\d{2}):(\d{2}):(\d{2})\sGMT$/
    );

    if (match) {
      const months = {
        Jan: 0, Feb: 1, Mar: 2, Apr: 3,
        May: 4, Jun: 5, Jul: 6, Aug: 7,
        Sep: 8, Oct: 9, Nov: 10, Dec: 11
      };

      return new Date(
        Number(match[3]),
        months[match[2]],
        Number(match[1]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6])
      );
    }

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  };

  const getRecordDate = (record) => {
    return parseAttendanceDate(
      record.login_time ||
      record.loginTime ||
      record.logout_time ||
      record.logoutTime
    );
  };

  const formatDateTime = (value) => {
    if (!value) return "N/A";

    const date = parseAttendanceDate(value);
    if (!date) return String(value);

    const pad = (n) => String(n).padStart(2, "0");

    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  };


  // ============================================================
  // SEARCH + VIEW FILTER
  // ============================================================

  const filteredAttendance = useMemo(() => {
    let records = Array.isArray(attendanceData)
      ? [...attendanceData]
      : [];

    // ----------------------------------------------------------
    // SEARCH
    // ----------------------------------------------------------

    const query = searchQuery
      .toLowerCase()
      .trim();

    if (query) {
      records = records.filter((record) => {
        const username = String(
          record.username || ""
        ).toLowerCase();

        const position = String(
          record.position || ""
        ).toLowerCase();

        return (
          username.includes(query) ||
          position.includes(query)
        );
      });
    }

    // ----------------------------------------------------------
    // DATE VIEW
    // ----------------------------------------------------------

    const now = new Date();

    if (attendanceView === "daily") {
      records = records.filter((record) => {
        const date = getRecordDate(record);

        if (!date) {
          return false;
        }

        return (
          date.getFullYear() ===
            now.getFullYear() &&
          date.getMonth() ===
            now.getMonth() &&
          date.getDate() ===
            now.getDate()
        );
      });
    }

    if (attendanceView === "weekly") {
      const startOfWeek = new Date(now);

      const day = startOfWeek.getDay();

      const difference =
        day === 0 ? 6 : day - 1;

      startOfWeek.setDate(
        startOfWeek.getDate() - difference
      );

      startOfWeek.setHours(
        0,
        0,
        0,
        0
      );

      const endOfWeek = new Date(
        startOfWeek
      );

      endOfWeek.setDate(
        endOfWeek.getDate() + 7
      );

      records = records.filter((record) => {
        const date = getRecordDate(record);

        return (
          date &&
          date >= startOfWeek &&
          date < endOfWeek
        );
      });
    }

    if (attendanceView === "monthly") {
      records = records.filter((record) => {
        const date = getRecordDate(record);

        if (!date) {
          return false;
        }

        return (
          date.getFullYear() ===
            now.getFullYear() &&
          date.getMonth() ===
            now.getMonth()
        );
      });
    }

    if (attendanceView === "yearly") {
      records = records.filter((record) => {
        const date = getRecordDate(record);

        if (!date) {
          return false;
        }

        return (
          date.getFullYear() ===
          now.getFullYear()
        );
      });
    }

    return records;
  }, [
    attendanceData,
    searchQuery,
    attendanceView,
  ]);

  // ============================================================
  // SEARCH BUTTON
  // ============================================================

  const handleSearch = () => {
    setSearchQuery(
      searchInput.trim()
    );
  };

  // ============================================================
  // ENTER KEY SEARCH
  // ============================================================

  const handleSearchKeyDown = (event) => {
    if (event.key === "Enter") {
      handleSearch();
    }
  };

  // ============================================================
  // ATTENDANCE STATUS UPDATE
  // ============================================================

  const handleAttendanceStatusChange = async (
    record,
    status
  ) => {
    try {
      const attendanceId =
        record.attendance_id ||
        record.id;

      if (!attendanceId) {
        alert(
          "Attendance ID not found."
        );
        return;
      }

      setUpdatingId(attendanceId);

      const result =
        await updateAttendanceStatus(
          attendanceId,
          status
        );

      if (!result?.success) {
        throw new Error(
          result?.message ||
            "Failed to update attendance status"
        );
      }

      // Update parent-provided records locally
      // without another dashboard request.
      record.attendance_status = status;
      record.status = status;

      // Force the component to reflect the changed object
      setSearchQuery((current) => current);

    } catch (error) {
      console.error(
        "Attendance status update error:",
        error
      );

      alert(
        error.message ||
          "Failed to update attendance status."
      );
    } finally {
      setUpdatingId(null);
    }
  };

  // ============================================================
  // RENDER
  // ============================================================

  return (
    <section
      className="content-section active"
      id="attendance"
    >

      <div className="card attendance-card">

        {/* ====================================================
            HEADER
        ==================================================== */}

        <div className="card-header attendance-card-header">

          <h3>
            Attendance Overview
          </h3>

          <select
            id="view-select"
            className="attendance-view-select"
            value={attendanceView}
            onChange={(event) =>
              setAttendanceView(
                event.target.value
              )
            }
          >
            <option value="daily">
              Daily
            </option>

            <option value="weekly">
              Weekly
            </option>

            <option value="monthly">
              Monthly
            </option>

            <option value="yearly">
              Yearly
            </option>
          </select>

        </div>

        {/* ====================================================
            BODY
        ==================================================== */}

        <div className="card-body attendance-card-body">

          {/* SEARCH */}

          <div className="attendance-search-row">

            <input
              type="text"
              className="attendance-search-input"
              placeholder="Search by username..."
              value={searchInput}
              onChange={(event) =>
                setSearchInput(
                  event.target.value
                )
              }
              onKeyDown={
                handleSearchKeyDown
              }
            />

            <button
              type="button"
              className="attendance-search-button"
              onClick={handleSearch}
            >
              <i className="fas fa-search"></i>
              <span>Search</span>
            </button>

          </div>

          {/* TABLE */}

          <div className="attendance-table-wrapper">

            <table
              className="attendance-table"
              id="attendance-table"
            >

              <thead>
                <tr>

                  <th>USERNAME</th>

                  <th>POSITION</th>

                  <th>LOGIN TIME</th>

                  <th>LOGOUT TIME</th>

                  <th>HOURS WORKED</th>

                  <th>STATUS</th>

                  <th>DAILY STATUS</th>

                  <th>ACTIONS</th>

                </tr>
              </thead>

              <tbody>

                {filteredAttendance.map(
                  (record, index) => {

                    const status =
                      record.attendance_status ||
                      record.status ||
                      "N/A";

                    const attendanceId =
                      record.attendance_id ||
                      record.id ||
                      index;

                    return (
                      <tr
                        key={attendanceId}
                      >

                        <td>
                          {record.username ||
                            "N/A"}
                        </td>

                        <td>
                          {record.position ||
                            "N/A"}
                        </td>

                        <td>
                          {formatDateTime(
                            record.login_time
                          )}
                        </td>

                        <td>
                          {formatDateTime(
                            record.logout_time
                          )}
                        </td>

                        <td className="hours-worked">
                          {record.hours_worked ||
                            "N/A"}
                        </td>

                        <td>

                          <span
                            className={
                              status ===
                              "Present"
                                ? "attendance-status present"
                                : "attendance-status absent"
                            }
                          >
                            {status}
                          </span>

                        </td>

                        <td>
                          {record.daily_status_submitted
                            ? "Yes"
                            : "No"}
                        </td>

                        <td>

                          <select
                            className="attendance-action-select"
                            value={
                              status ===
                              "Absent"
                                ? "Absent"
                                : "Present"
                            }
                            disabled={
                              updatingId ===
                              attendanceId
                            }
                            onChange={(event) =>
                              handleAttendanceStatusChange(
                                record,
                                event.target.value
                              )
                            }
                          >

                            <option value="Present">
                              Present
                            </option>

                            <option value="Absent">
                              Absent
                            </option>

                          </select>

                        </td>

                      </tr>
                    );
                  }
                )}

              </tbody>

            </table>

            {filteredAttendance.length ===
              0 && (
              <div className="attendance-empty">
                No attendance records available.
              </div>
            )}

          </div>

        </div>

      </div>

    </section>
  );
}

export default AttendanceModule;