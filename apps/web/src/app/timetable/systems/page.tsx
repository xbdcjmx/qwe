"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Building2,
  Check,
  ChevronRight,
  Globe,
  GraduationCap,
  MapPin,
  Search,
  X,
} from "lucide-react";
import {
  CHINESE_UNIVERSITIES,
  DEFAULT_UNIVERSITY,
  filterUniversitiesCatalog,
  getPresetSystemsForUniversity,
  locateProvinceUniversities,
  PROVINCES,
  type UniversityItem,
} from "@/data/university-locator";
import {
  createSchool,
  createSchoolSystem,
  errorMessage,
  fetchSchools,
  fetchSchoolSystems,
  fetchSemesterById,
} from "@/lib/api";
import { getAuthSession } from "@/lib/auth-session";
import type { School, SchoolSystem, UserAgentMode } from "@/lib/types";
import { validatePortalUrl } from "@/lib/portal-collector";

interface DisplaySystem {
  id: string;
  schoolId: string;
  name: string;
  audienceTag: string;
  iconType: string;
  loginUrl: string;
  systemType: string;
  userAgentMode: UserAgentMode;
  adapterId?: string | null;
}

/** UI 组件：渲染systembadge图标界面与交互。 */
function SystemBadgeIcon({ iconType }: { iconType: string }) {
  if (iconType === "grad") {
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-600 text-white shadow-xs">
        <BookOpen className="h-5 w-5" />
      </span>
    );
  }
  if (iconType === "undergrad") {
    return (
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#4B7BFF] to-sky-500 text-white shadow-xs">
        <GraduationCap className="h-5 w-5" />
      </span>
    );
  }
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
      <Building2 className="h-5 w-5" />
    </span>
  );
}

/** UI 组件：渲染systemselectorinner界面与交互。 */
function SystemSelectorInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const paramSchoolId = searchParams.get("schoolId");
  const paramSemesterId = searchParams.get("semesterId") || "";

  const [semesterName, setSemesterName] = useState("当前学期");
  const [selectedUni, setSelectedUni] = useState<UniversityItem>(
    () =>
      CHINESE_UNIVERSITIES.find((u) => u.id === paramSchoolId) ||
      DEFAULT_UNIVERSITY,
  );
  const [backendSchools, setBackendSchools] = useState<School[]>([]);
  const [systems, setSystems] = useState<DisplaySystem[]>(() =>
    getPresetSystemsForUniversity(
      CHINESE_UNIVERSITIES.find((u) => u.id === paramSchoolId) ||
        DEFAULT_UNIVERSITY,
    ).map((s) => ({ ...s, schoolId: paramSchoolId || DEFAULT_UNIVERSITY.id })),
  );
  const [selectedSystemId, setSelectedSystemId] = useState<string>("");

  // 自动匹配已登录账号的注册学校，避免固定落到默认示例高校
  useEffect(() => {
    if (paramSchoolId) return;
    const userSchool = getAuthSession()?.account?.school?.trim();
    if (!userSchool) return;
    const matched = CHINESE_UNIVERSITIES.find(
      (u) => u.name === userSchool || u.name.includes(userSchool) || userSchool.includes(u.name),
    );
    if (matched) {
      setSelectedUni(matched);
    }
  }, [paramSchoolId]);

  useEffect(() => {
    const onRootBack = () => {
      if (typeof window !== "undefined" && window.history.length > 1) {
        router.back();
      } else {
        router.replace("/timetable");
      }
    };
    window.addEventListener("scholarpulse:root-back", onRootBack);
    return () => window.removeEventListener("scholarpulse:root-back", onRootBack);
  }, [router]);

  // Nationwide Picker + Locator Drawer
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeProvince, setActiveProvince] = useState<string>("全部");
  const [locating, setLocating] = useState(false);
  const [locationLabel, setLocationLabel] = useState<string | null>(null);

  // Add Custom School/System + Help Modal
  const [addOpen, setAddOpen] = useState(false);
  const [customUrl, setCustomUrl] = useState("");
  const [newSysName, setNewSysName] = useState("");
  const [newAudienceTag, setNewAudienceTag] = useState("");
  const [newLoginUrl, setNewLoginUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!paramSemesterId) return;
    fetchSemesterById(paramSemesterId)
      .then((sem) => setSemesterName(sem.name))
      .catch(() => {});
  }, [paramSemesterId]);

  useEffect(() => {
    fetchSchools({ province: activeProvince, q: searchQuery, limit: 400 })
      .then((rows) => setBackendSchools(rows))
      .catch(() => setBackendSchools([]));
  }, [activeProvince, searchQuery]);

  // Load systems for selected university (backend + instant nationwide preset fallback)
  useEffect(() => {
    let active = true;
    const presetList: DisplaySystem[] = getPresetSystemsForUniversity(selectedUni).map((p) => ({
      ...p,
      schoolId: selectedUni.id,
    }));
    setSystems(presetList);
    setSelectedSystemId(presetList[0]?.id || "");

    fetchSchoolSystems(selectedUni.id)
      .then((rows: SchoolSystem[]) => {
        if (!active || rows.length === 0) return;
        const mapped: DisplaySystem[] = rows.map((r) => ({
          id: r.id,
          schoolId: r.schoolId,
          name: r.name,
          audienceTag: r.audienceTag,
          iconType: r.iconType,
          loginUrl: r.loginUrl,
          systemType: r.systemType,
          userAgentMode: r.userAgentMode,
          adapterId: r.adapterId,
        }));
        setSystems(mapped);
        setSelectedSystemId(mapped[0]?.id || "");
      })
      .catch(() => {
        // Preset fallback already displayed immediately
      });
    return () => {
      active = false;
    };
  }, [selectedUni]);

  const combinedUniversities = useMemo(() => {
    const localList = filterUniversitiesCatalog(searchQuery, activeProvince);
    const seen = new Set(localList.map((u) => u.name));
    const extras: UniversityItem[] = backendSchools
      .filter((s) => !seen.has(s.name))
      .map((s) => ({
        id: s.id,
        name: s.name,
        shortName: s.pinyin || undefined,
        province: s.province || "全国",
        systemType: "其他",
        portalUrl: "",
      }));
    return [...localList, ...extras]
      .sort((a, b) => (a.id === DEFAULT_UNIVERSITY.id ? -1 : b.id === DEFAULT_UNIVERSITY.id ? 1 : 0))
      .slice(0, 60);
  }, [searchQuery, activeProvince, backendSchools]);

  const handleLocateNearest = async () => {
    setLocating(true);
    setLocationLabel(null);
    try {
      const located = await locateProvinceUniversities();
      setActiveProvince(located.province);
      setLocationLabel(
        located.mode === "gps"
          ? `已定位：${located.province} · ${located.capital}`
          : `已切换至：${located.province}`,
      );
      if (located.universities.length > 0 && !located.universities.some((u) => u.id === selectedUni.id)) {
        // Keep SYLU as preferred in Liaoning, otherwise pick first university in located province
        const liaoHit = located.universities.find((u) => u.id === DEFAULT_UNIVERSITY.id);
        setSelectedUni(liaoHit || located.universities[0]);
      }
    } finally {
      setLocating(false);
    }
  };

  const handleAddSystem = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const check = validatePortalUrl(newLoginUrl);
    if (!check.valid) {
      setErrorMsg(check.reason || "请输入有效的 http:// 或 https:// 网址");
      return;
    }
    setSaving(true);
    try {
      let schoolId = selectedUni.id;
      try {
        const createdSch = await createSchool({
          id: selectedUni.id,
          name: selectedUni.name,
          province: selectedUni.province,
        });
        schoolId = createdSch.id;
      } catch {
        // Already exists on backend
      }
      const createdSys = await createSchoolSystem(schoolId, {
        name: newSysName.trim() || "教务系统",
        audienceTag: newAudienceTag.trim() || "本科/专科",
        iconType: newAudienceTag.includes("研") ? "grad" : "undergrad",
        loginUrl: check.normalized || newLoginUrl.trim(),
        systemType: "zf_new",
        userAgentMode: "desktop",
      });
      const nextItem: DisplaySystem = {
        id: createdSys.id,
        schoolId: createdSys.schoolId,
        name: createdSys.name,
        audienceTag: createdSys.audienceTag,
        iconType: createdSys.iconType,
        loginUrl: createdSys.loginUrl,
        systemType: createdSys.systemType,
        userAgentMode: createdSys.userAgentMode,
      };
      setSystems((prev) => [...prev, nextItem]);
      setSelectedSystemId(nextItem.id);
      setAddOpen(false);
      setNewLoginUrl("");
    } catch (err) {
      setErrorMsg(errorMessage(err).message);
    } finally {
      setSaving(false);
    }
  };

  const selectedSystem = systems.find((s) => s.id === selectedSystemId) || systems[0] || null;
  const customCheck = customUrl.trim() ? validatePortalUrl(customUrl) : null;

  const enterBrowser = () => {
    if (!selectedSystem) return;
    const params = new URLSearchParams({
      systemId: selectedSystem.id,
      schoolId: selectedSystem.schoolId,
      loginUrl: selectedSystem.loginUrl,
      ua: selectedSystem.userAgentMode,
      systemType: selectedSystem.systemType,
      title: selectedSystem.name === "教务系统" ? "教学管理信息服务平台" : `${selectedUni.name} · ${selectedSystem.name}`,
    });
    if (selectedSystem.adapterId) params.set("adapterId", selectedSystem.adapterId);
    if (paramSemesterId) params.set("semesterId", paramSemesterId);
    router.push(`/timetable/import-browser?${params.toString()}`);
  };

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col pb-8 pt-[env(safe-area-inset-top,0px)]">
      {/* Top Bar unified with full-width translucent subpage headers */}
      <header className="liquid-glass sticky top-0 z-20 flex h-12 items-center justify-between border-b border-stroke/50 px-2 dark:border-white/10">
        <button
          type="button"
          onClick={() => {
            if (typeof window !== "undefined" && window.history.length > 1) {
              router.back();
            } else {
              router.push(paramSemesterId ? `/timetable?semesterId=${encodeURIComponent(paramSemesterId)}` : "/timetable");
            }
          }}
          className="pressable inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-primary"
          aria-label="返回"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          <span>返回</span>
        </button>
        <h1 className="truncate px-2 text-[15.5px] font-semibold text-fg">
          {selectedUni.name}
        </h1>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="liquid-glass-banner pressable inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium text-[#4B7BFF]"
          data-testid="switch-university-btn"
        >
          <MapPin className="h-3 w-3" />
          换校/定位
        </button>
      </header>

      <main className="flex-1 px-4 pt-3 pb-10">
        {/* Top Semester Summary Card */}
        <div className="liquid-glass-banner rounded-[22px] px-4 py-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-slate-500">当前导入课表学期为</span>
            <span className="text-[13.5px] font-semibold text-[#4B7BFF]">{semesterName}</span>
          </div>
          <p className="mt-1 text-[11.5px] text-slate-400">返回课程表页面即可切换学期</p>
        </div>

        {/* Section Heading & Help Link */}
        <div className="mt-5">
          <h2 className="text-[18px] font-bold tracking-tight text-fg">
            请选择可「查询课表」的系统
          </h2>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-400">
            如果学校存在多个教务入口，请选择对应身份后点击「进入」。
          </p>

          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="liquid-glass-card pressable mt-3.5 flex w-full items-center justify-between !rounded-2xl px-4 py-2.5 text-[12.5px] font-medium text-[#4B7BFF] hover:brightness-[1.03]"
          >
            <span>不确定选哪个系统？点此查看说明</span>
            <ChevronRight className="h-4 w-4 shrink-0" />
          </button>
        </div>

        {/* Radio System Cards matching Screenshot 1 */}
        <div className="mt-5 space-y-3">
          {systems.map((sys) => {
            const selected = selectedSystem?.id === sys.id;
            return (
              <div
                key={sys.id}
                role="radio"
                aria-checked={selected}
                tabIndex={0}
                onClick={() => setSelectedSystemId(sys.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedSystemId(sys.id);
                  }
                }}
                className={`pressable flex cursor-pointer items-center justify-between px-4 py-4 transition ${
                  selected
                    ? "liquid-glass-banner !rounded-[22px] border-[1.5px] border-[#4B7BFF]/75 ring-2 ring-[#4B7BFF]/15"
                    : "liquid-glass-card !rounded-[22px] hover:brightness-[1.03]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <SystemBadgeIcon iconType={sys.iconType} />
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-bold text-fg">{sys.name}</p>
                    <p className="mt-0.5 text-[12px] text-fg-subtle">{sys.audienceTag}</p>
                  </div>
                </div>
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition ${
                    selected
                      ? "liquid-glass-primary"
                      : "border-[1.5px] border-stroke bg-white/70 dark:bg-white/10"
                  }`}
                >
                  {selected ? <Check className="h-3.5 w-3.5" strokeWidth={2.8} /> : null}
                </span>
              </div>
            );
          })}
        </div>

        {/* Primary CTA Button matching Screenshot 1 */}
        <button
          type="button"
          disabled={!selectedSystem}
          onClick={enterBrowser}
          className="liquid-glass-primary pressable mt-6 w-full rounded-[18px] py-3.5 text-[15px] font-semibold disabled:opacity-45"
        >
          进入
        </button>

        {/* Discreet secondary links for adding portal or direct URL */}
        <div className="mt-5 flex items-center justify-center gap-4 text-[12px] text-slate-400">
          <button type="button" onClick={() => setAddOpen((v) => !v)} className="hover:text-[#4B7BFF]">
            + 添加自定义教务入口
          </button>
          <span>·</span>
          <button type="button" onClick={() => setPickerOpen(true)} className="hover:text-[#4B7BFF]">
            检索全国高校 ({CHINESE_UNIVERSITIES.length}所)
          </button>
        </div>

        {addOpen ? (
          <form onSubmit={handleAddSystem} className="liquid-glass-card mt-4 space-y-2.5 p-4">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-bold text-fg">补充教务系统入口</p>
              <button type="button" onClick={() => setAddOpen(false)} className="text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newSysName}
                onChange={(e) => setNewSysName(e.target.value)}
                placeholder="输入教务系统名称"
                className="input-base"
                required
              />
              <input
                type="text"
                value={newAudienceTag}
                onChange={(e) => setNewAudienceTag(e.target.value)}
                placeholder="输入适用标签（选填）"
                className="input-base"
              />
            </div>
            <input
              type="url"
              value={newLoginUrl}
              onChange={(e) => setNewLoginUrl(e.target.value)}
              placeholder="教务入口 URL (https://...)"
              className="input-base"
              required
            />
            {errorMsg ? <p className="text-[12px] text-rose-600">{errorMsg}</p> : null}
            <button
              type="submit"
              disabled={saving}
              className="liquid-glass-primary pressable w-full rounded-xl py-2 text-[13px] font-semibold"
            >
              {saving ? "保存中..." : "保存并添加到上方列表"}
            </button>
          </form>
        ) : null}
      </main>

      {/* Nationwide University Picker + Geolocation Drawer */}
      {pickerOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/30 backdrop-blur-[8px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="选择全国高校与定位大学"
        >
          <div className="liquid-glass-sheet flex max-h-[86vh] w-full max-w-md flex-col rounded-t-[28px] sm:rounded-[28px]">
            <div className="flex items-center justify-between border-b border-white/35 px-5 py-4 dark:border-white/10">
              <div>
                <h3 className="text-[16px] font-bold text-fg">选择所在高校（全国院校库）</h3>
                <p className="text-[11.5px] text-slate-500">支持 GPS 省份定位与拼音/简称搜索</p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="liquid-glass-btn pressable rounded-full p-1.5 text-fg-muted hover:text-fg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 border-b border-white/35 px-5 py-3 dark:border-white/10">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索清华大学、沈阳理工、正方..."
                    className="input-base !pl-9"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleLocateNearest()}
                  disabled={locating}
                  className="liquid-glass-banner pressable inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-[12px] font-semibold text-[#4B7BFF]"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  {locating ? "定位中" : "定位大学"}
                </button>
              </div>

              {locationLabel ? (
                <p className="text-[12px] font-medium text-[#4B7BFF]">{locationLabel}</p>
              ) : null}

              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {PROVINCES.map((prov) => (
                  <button
                    key={prov}
                    type="button"
                    onClick={() => setActiveProvince(prov)}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      activeProvince === prov
                        ? "liquid-glass-primary"
                        : "liquid-glass-btn text-fg-muted hover:text-fg"
                    }`}
                  >
                    {prov}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto px-5 py-3">
              {combinedUniversities.map((uni) => {
                const isActive = uni.id === selectedUni.id;
                return (
                  <button
                    key={uni.id}
                    type="button"
                    onClick={() => {
                      setSelectedUni(uni);
                      setPickerOpen(false);
                    }}
                    className={`pressable flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition ${
                      isActive ? "liquid-glass-banner text-[#4B7BFF]" : "liquid-glass-card !rounded-2xl hover:brightness-[1.03]"
                    }`}
                  >
                    <div>
                      <p className="text-[13.5px] font-semibold text-fg">{uni.name}</p>
                      <p className="text-[11px] text-fg-subtle">
                        {uni.province} · {uni.systemType}
                      </p>
                    </div>
                    {isActive ? <Check className="h-4 w-4 text-[#4B7BFF]" /> : null}
                  </button>
                );
              })}

              {/* Custom Direct URL option */}
              <div className="mt-3 border-t border-white/35 pt-3 dark:border-white/10">
                <p className="mb-1.5 text-[12px] font-semibold text-fg-muted">或直接输入教务网址进入</p>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={customUrl}
                    onChange={(e) => setCustomUrl(e.target.value)}
                    placeholder="https://jw.example.edu/"
                    className="input-base flex-1"
                  />
                  <button
                    type="button"
                    disabled={!customCheck?.valid}
                    onClick={() => {
                      const p = new URLSearchParams({
                        customUrl: customCheck?.normalized || customUrl.trim(),
                        ua: "desktop",
                        systemType: "generic",
                      });
                      if (paramSemesterId) p.set("semesterId", paramSemesterId);
                      router.push(`/timetable/import-browser?${p.toString()}`);
                    }}
                    className="liquid-glass-primary pressable shrink-0 rounded-xl px-3.5 py-2 text-[12px] font-semibold disabled:opacity-45"
                  >
                    <Globe className="inline h-3.5 w-3.5" /> 进入
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Help Modal */}
      {helpOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/30 backdrop-blur-[8px] px-4"
          role="dialog"
          aria-modal="true"
          aria-label="教务系统选择帮助"
        >
          <div className="liquid-glass-sheet w-full max-w-sm rounded-[28px] p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-bold text-fg">如何选择可以查询[课程表]的系统？</h3>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="liquid-glass-btn pressable rounded-full p-1.5 text-fg-muted hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 space-y-2.5 text-[13px] leading-relaxed text-slate-600">
              <p><strong>1. 本/专科生：</strong>通常选择带有「本科/专科」标签的「教务系统」。</p>
              <p><strong>2. 硕士/博士生：</strong>请选择「研究生教务」培养管理平台。</p>
              <p><strong>3. 网址变更：</strong>若系统入口更新，点击右上角「换校/定位」或进入浏览器后点「网址有误?」即可当场修改。</p>
            </div>
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="liquid-glass-primary pressable mt-4 w-full rounded-xl py-2.5 text-[13px] font-semibold"
            >
              我明白了
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 页面组件：渲染systemselector视图并管理页面交互状态。 */
export default function SystemSelectorPage() {
  return (
    <Suspense fallback={<div className="p-6 text-center text-[13px] text-slate-500">正在加载高校系统...</div>}>
      <SystemSelectorInner />
    </Suspense>
  );
}
