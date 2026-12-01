import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  buildCourseColorMap,
  calculateWeekStatus,
  computeCourseHash,
  COURSE_COLOR_PALETTE,
  getWeekDates,
  groupOverlappingCourses,
  normalizeCourseColorKey,
  parseCourseCell,
  parseWeeks,
  resolvePastelCourseTheme,
} from "../src/lib/timetable-domain.ts";

// 1. parseWeeks tests
assert.deepEqual(parseWeeks("1-5周").weeks, [1, 2, 3, 4, 5]);
assert.deepEqual(parseWeeks("第2~6周").weeks, [2, 3, 4, 5, 6]);
assert.deepEqual(parseWeeks("1-6周(单)").weeks, [1, 3, 5]);
assert.deepEqual(parseWeeks("1-6双周").weeks, [2, 4, 6]);
assert.deepEqual(parseWeeks("1-3, 5, 7-11(单), 14-16(双)").weeks, [1, 2, 3, 5, 7, 9, 11, 14, 16]);
assert.deepEqual(parseWeeks("1、3、5-8周").weeks, [1, 3, 5, 6, 7, 8]);
assert.deepEqual(parseWeeks("1-5,9-13周(单)").weeks, [1, 3, 5, 9, 11, 13]);
assert.deepEqual(parseWeeks("第5周").weeks, [5]);
assert.deepEqual(parseWeeks("4,4,2,2").weeks, [2, 4]);

const outOfRange = parseWeeks("31-35周");
assert.deepEqual(outOfRange.weeks, []);
assert.ok(outOfRange.warnings.length > 0);

const emptyResult = parseWeeks("");
assert.deepEqual(emptyResult.weeks, []);
assert.ok(emptyResult.warnings.length > 0);

const invalidRange = parseWeeks("12-4周");
assert.deepEqual(invalidRange.weeks, []);
assert.ok(invalidRange.warnings.length > 0);

const garbage = parseWeeks("暂未安排");
assert.deepEqual(garbage.weeks, []);
assert.ok(garbage.warnings.length > 0);

// 2. parseCourseCell tests (synthetic abstract course names only)
const singleCell = parseCourseCell("Alpha Subject [Class 01]<br>1-8周(单)<br>(3-4节)<br>教师：Prof. A<br>教室：Room 101");
assert.equal(singleCell.length, 1);
assert.equal(singleCell[0].name, "Alpha Subject");
assert.equal(singleCell[0].className, "Class 01");
assert.deepEqual(singleCell[0].weeks, [1, 3, 5, 7]);
assert.equal(singleCell[0].startSection, 3);
assert.equal(singleCell[0].endSection, 4);
assert.equal(singleCell[0].teacher, "Prof. A");
assert.equal(singleCell[0].location, "Room 101");

const multiCell = parseCourseCell(
  "Subject One<br>1-4周<br>@Hall-A<hr>Subject Two<br>5-8周(双)<br>Prof. B<br>Lab 202",
);
assert.equal(multiCell.length, 2);
assert.equal(multiCell[0].name, "Subject One");
assert.equal(multiCell[0].location, "Hall-A");
assert.deepEqual(multiCell[0].weeks, [1, 2, 3, 4]);
assert.equal(multiCell[1].name, "Subject Two");
assert.deepEqual(multiCell[1].weeks, [6, 8]);
assert.equal(multiCell[1].location, "Lab 202");

// 3. computeCourseHash matches Node crypto SHA-256 byte-for-byte
const sampleCourse = {
  name: "Course X",
  className: "Sec 1",
  teacher: "T1",
  location: "B102",
  dayOfWeek: 3,
  startSection: 1,
  endSection: 2,
  weeks: [4, 2, 2, 1],
};
const expectedHash = crypto
  .createHash("sha256")
  .update("Course X|Sec 1|T1|B102|3|1|2|1,2,4")
  .digest("hex");
assert.equal(computeCourseHash(sampleCourse), expectedHash);

// 4. calculateWeekStatus (ISO Monday alignment + boundary conditions)
assert.equal(calculateWeekStatus(null).state, "unconfigured");
assert.equal(calculateWeekStatus(null).label, "未设置开学日");

// 2026-09-09 is a Wednesday -> its Monday is 2026-09-07
const wedStart = calculateWeekStatus("2026-09-09", "2026-09-07", 20);
assert.equal(wedStart.mondayStr, "2026-09-07");
assert.equal(wedStart.state, "in_progress");
assert.equal(wedStart.currentWeek, 1);
assert.equal(wedStart.label, "第 1 周");

// Sunday of week 1 (2026-09-13) -> still Week 1
assert.equal(calculateWeekStatus("2026-09-09", "2026-09-13", 20).currentWeek, 1);
// Next Monday (2026-09-14) -> Week 2
assert.equal(calculateWeekStatus("2026-09-09", "2026-09-14", 20).currentWeek, 2);
// Before semester starts (2026-09-06) -> not_started
const before = calculateWeekStatus("2026-09-07", "2026-09-06", 20);
assert.equal(before.state, "not_started");
assert.equal(before.label, "未开学");
// After semester ends (Week 21 -> 2027-01-25) -> holiday
const after = calculateWeekStatus("2026-09-07", "2027-01-25", 20);
assert.equal(after.state, "holiday");
assert.equal(after.label, "假期中");

// getWeekDates returns 7 days Mon..Sun
const week2Dates = getWeekDates("2026-09-09", 2, new Date(2026, 8, 15));
assert.equal(week2Dates.days.length, 7);
assert.equal(week2Dates.days[0].isoDate, "2026-09-14");
assert.equal(week2Dates.days[1].isToday, true);
assert.equal(week2Dates.days[6].isoDate, "2026-09-20");

// 5. groupOverlappingCourses (prioritizes current week & tracks conflictCount)
const courses = [
  {
    courseHash: "h1",
    name: "Course NonCurrent",
    dayOfWeek: 1,
    startSection: 1,
    endSection: 2,
    weeks: [2, 4],
    source: "jw_import",
  },
  {
    courseHash: "h2",
    name: "Course Current",
    dayOfWeek: 1,
    startSection: 2,
    endSection: 3,
    weeks: [1, 3],
    source: "jw_import",
  },
  {
    courseHash: "h3",
    name: "Course Separate",
    dayOfWeek: 2,
    startSection: 5,
    endSection: 6,
    weeks: [1],
    source: "manual",
  },
];

const clustersWithNonCurrent = groupOverlappingCourses(courses, 1, true);
assert.equal(clustersWithNonCurrent.length, 2);
assert.equal(clustersWithNonCurrent[0].primary.name, "Course Current");
assert.equal(clustersWithNonCurrent[0].primary.isCurrentWeek, true);
assert.equal(clustersWithNonCurrent[0].conflictCount, 2);
assert.equal(clustersWithNonCurrent[1].primary.name, "Course Separate");
assert.equal(clustersWithNonCurrent[1].conflictCount, 0);

const clustersOnlyCurrent = groupOverlappingCourses(courses, 1, false);
assert.equal(clustersOnlyCurrent[0].conflictCount, 0);

// Sunday startDate (2026-09-13) aligns back to Monday 2026-09-07
const sunStart = calculateWeekStatus("2026-09-13", "2026-09-14", 20);
assert.equal(sunStart.mondayStr, "2026-09-07");
assert.equal(sunStart.currentWeek, 2);

// Invalid date fallback
assert.equal(calculateWeekStatus("not-a-date").state, "unconfigured");

// Transitive 3-way overlap + manual priority over jw_import when both active
const multiOverlap = groupOverlappingCourses(
  [
    {
      courseHash: "a1",
      name: "Imported",
      dayOfWeek: 4,
      startSection: 1,
      endSection: 2,
      weeks: [2],
      source: "jw_import",
    },
    {
      courseHash: "a2",
      name: "Manual",
      dayOfWeek: 4,
      startSection: 2,
      endSection: 3,
      weeks: [2],
      source: "manual",
    },
    {
      courseHash: "a3",
      name: "Chained",
      dayOfWeek: 4,
      startSection: 3,
      endSection: 4,
      weeks: [2],
      source: "audit",
    },
  ],
  2,
  true,
);
assert.equal(multiOverlap.length, 1);
assert.equal(multiOverlap[0].conflictCount, 3);
assert.equal(multiOverlap[0].primary.name, "Manual");

// 6. 16-color pastel palette & identical-course color consistency
assert.equal(COURSE_COLOR_PALETTE.length, 16);
assert.equal(COURSE_COLOR_PALETTE[0], "#DCEEFF");
assert.equal(COURSE_COLOR_PALETTE[15], "#FFE0EB");
assert.ok(!COURSE_COLOR_PALETTE.includes("#FFEBE3"));
assert.equal(resolvePastelCourseTheme("#2563EB").swatch, "#DCEEFF");
assert.equal(resolvePastelCourseTheme("#FFEBE3").swatch, "#FFE0EB");
assert.equal(resolvePastelCourseTheme("#D8F5E5", "任意课程").swatch, "#D8F5E5");
const sameCourseMap = buildCourseColorMap([
  { name: "高等数学A1", color: "#2563EB" },
  { name: " 高等数学 A1 ", color: "#7C3AED" },
  { name: "大学物理B", color: "#0891B2" },
]);
assert.equal(
  sameCourseMap.get(normalizeCourseColorKey("高等数学A1"))?.swatch,
  sameCourseMap.get(normalizeCourseColorKey(" 高等数学 A1 "))?.swatch,
);
assert.ok(resolvePastelCourseTheme(null, "高等数学").bg.startsWith("rgba("));

console.log("timetable-domain check OK: all pure algorithm assertions passed.");
