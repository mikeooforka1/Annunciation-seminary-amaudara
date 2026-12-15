import React from "react";

const SpreadsheetExportHeader = ({
  classLabel = "",
  academicYear = "",
  academicSession = "",
  term = "",
  nextTermBegins = "",
  studentCount = 0,
  subjectCount = 0
}) => (
  <div
    id="spreadsheet-export-header"
    aria-hidden="true"
    className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
    style={{ color: "#0f172a", position: "absolute", left: "-10000px", top: 0 }}
  >
    <div className="flex flex-col justify-between gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-start">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-700">
          Annunciation Seminary Amaudara
        </p>
        <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">
          Academic Results Spreadsheet
        </h2>
      </div>
      <div className="rounded-full border border-blue-100 bg-blue-50 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-blue-800">
        Official class record
      </div>
    </div>
    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {[
        ["Class", classLabel ? classLabel.toUpperCase() : "—"],
        ["Academic Year", academicYear || "—"],
        ["Academic Session", academicSession || "—"],
        ["Term", term || "—"],
        ["Next Term Begins", nextTermBegins || "—"],
        ["Students / Subjects", `${studentCount} / ${subjectCount}`]
      ].map(([label, value]) => (
        <div key={label} className="min-w-0 rounded-xl bg-slate-50 px-3 py-2">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
          <p className="mt-1 break-words text-sm font-bold text-slate-900">{value}</p>
        </div>
      ))}
    </div>
  </div>
);

export default SpreadsheetExportHeader;
