import {
  createContext,
  startTransition,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import type { ChangeEvent } from "react";
import {
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams
} from "react-router-dom";
import { bootstrapDb, readAppSnapshot, writeAppSnapshot } from "./lib/db";
import type {
  AppSnapshot,
  Assignment,
  ClassId,
  Classroom,
  ClassroomDraft,
  DashboardRange,
  PeriodAssignmentSummary,
  PeriodStudentSummary,
  Student,
  StudentDraft,
  Submission
} from "./lib/types";
import { CLASSROOM_ACCENTS, DEFAULT_APP_TITLE } from "./lib/types";
import {
  assignmentStats,
  buildNfcUrl,
  createAssignmentRecord,
  ensureSubmission,
  findSubmission,
  formatDateLabel,
  formatRate,
  getClassroom,
  getDateWindow,
  getPeriodAssignmentSummaries,
  getPeriodStudentSummaries,
  parseCsvRows,
  resolveClassroomId,
  sanitizeStudentNo,
  sanitizeTagId,
  toAssignmentTitle,
  toInputDate,
  upsertClassroomList,
  upsertStudentList
} from "./lib/utils";

const SESSION_KEY = "nfc-homework-session";
const TEMPLATE_CSV_PATH = "/templates/学生档案导入模板.csv";
const TEMPLATE_XLSX_PATH = "/templates/学生档案导入模板.xlsx";

type SaveClassroomResult = {
  message: string;
  classroomId?: string;
};

type DeleteClassroomResult = {
  ok: boolean;
  message: string;
};

type StoreValue = {
  snapshot: AppSnapshot;
  authenticated: boolean;
  login: (password: string) => boolean;
  logout: () => void;
  changePassword: (currentPassword: string, nextPassword: string) => Promise<string>;
  updateAppTitle: (title: string) => Promise<string>;
  saveClassroom: (draft: ClassroomDraft) => Promise<SaveClassroomResult>;
  deleteClassroom: (classroomId: string) => Promise<DeleteClassroomResult>;
  saveStudent: (draft: StudentDraft) => Promise<string>;
  importStudents: (classId: ClassId, file: File) => Promise<string>;
  deleteStudent: (studentId: string) => Promise<void>;
  createAssignment: (
    classId: ClassId,
    date: string,
    title: string
  ) => Promise<string>;
  setActiveAssignment: (assignmentId: string) => Promise<void>;
  updateSubmission: (
    assignmentId: string,
    studentId: string,
    patch: Partial<Submission>
  ) => Promise<void>;
  clearBusinessData: () => Promise<void>;
};

const AppContext = createContext<StoreValue | null>(null);

function useAppStore() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error("App context is unavailable.");
  }

  return context;
}

function resolveRouteClassroomId(classrooms: Classroom[], rawClassId: string | undefined) {
  if (rawClassId && classrooms.some((classroom) => classroom.id === rawClassId)) {
    return rawClassId;
  }

  return classrooms[0]?.id ?? "";
}

function AppLayout() {
  return (
    <div className="device-shell">
      <div className="app-chrome">
        <div className="ambient ambient-left" />
        <div className="ambient ambient-right" />
        <div className="grain" />
        <main className="page-scroll">
          <Outlet />
        </main>
        <BottomNav />
      </div>
    </div>
  );
}

function BottomNav() {
  const { pathname } = useLocation();
  const { snapshot } = useAppStore();
  const currentClassId =
    snapshot.settings.classrooms.find((classroom) =>
      pathname.includes(`/classes/${classroom.id}/`)
    )?.id ?? snapshot.settings.classrooms[0]?.id;

  if (pathname.startsWith("/nfc/")) {
    return null;
  }

  return (
    <nav className="bottom-nav">
      <NavLink
        className={`bottom-nav-link${pathname === "/home" ? " is-active" : ""}`}
        end
        to="/home"
      >
        主页
      </NavLink>
      <NavLink
        className={`bottom-nav-link${pathname === "/classes" ? " is-active" : ""}`}
        end
        to="/classes"
      >
        总览
      </NavLink>
      <NavLink
        className={`bottom-nav-link${/\/classes\/[^/]+\/students/.test(pathname) ? " is-active" : ""}`}
        to={currentClassId ? `/classes/${currentClassId}/students` : "/classes"}
      >
        名册
      </NavLink>
      <NavLink
        className={`bottom-nav-link${pathname.startsWith("/dashboard") ? " is-active" : ""}`}
        to="/dashboard"
      >
        后台
      </NavLink>
      <NavLink
        className={`bottom-nav-link${pathname.startsWith("/settings") ? " is-active" : ""}`}
        to="/settings"
      >
        设置
      </NavLink>
    </nav>
  );
}

function ProtectedRoute() {
  const { authenticated } = useAppStore();
  const location = useLocation();

  if (!authenticated) {
    return (
      <Navigate
        replace
        to={`/login?next=${encodeURIComponent(
          location.pathname + location.search
        )}`}
      />
    );
  }

  return <Outlet />;
}

function LoginPage() {
  const { login, changePassword } = useAppStore();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [showChange, setShowChange] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const nextPath = searchParams.get("next") || "/home";

  function handleLogin() {
    const ok = login(password);
    if (!ok) {
      setMessage("密码不正确，请重新输入。");
      return;
    }

    navigate(nextPath, { replace: true });
  }

  async function handleChangePassword() {
    if (nextPassword.length < 4) {
      setMessage("新密码至少为 4 位。");
      return;
    }

    if (nextPassword !== confirmPassword) {
      setMessage("两次输入的新密码不一致。");
      return;
    }

    const result = await changePassword(currentPassword, nextPassword);
    setMessage(result);

    if (result.includes("成功")) {
      setShowChange(false);
      setCurrentPassword("");
      setNextPassword("");
      setConfirmPassword("");
    }
  }

  return (
    <div className="login-shell">
      <section className="hero-card">
        <div className="hero-copy">
          <p className="eyebrow">iPhone-first PWA</p>
          <h2>让 NFC 交收像原生 App 一样顺手。</h2>
          <p className="muted-copy">
            班级、名册、作业、扫描和统计都围绕教师的手机操作节奏设计。
          </p>
        </div>
        <HeroGlyph />
      </section>

      <section className="panel">
        <label className="field">
          <span>管理员密码</span>
          <input
            autoComplete="current-password"
            inputMode="numeric"
            maxLength={12}
            placeholder="默认 0000"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <button className="primary-button" type="button" onClick={handleLogin}>
          进入系统
        </button>

        <button
          className="secondary-button"
          type="button"
          onClick={() => setShowChange((current) => !current)}
        >
          {showChange ? "收起修改密码" : "修改密码"}
        </button>

        {showChange ? (
          <div className="sub-panel">
            <label className="field">
              <span>当前密码</span>
              <input
                inputMode="numeric"
                maxLength={12}
                type="password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </label>
            <label className="field">
              <span>新密码</span>
              <input
                inputMode="numeric"
                maxLength={12}
                type="password"
                value={nextPassword}
                onChange={(event) => setNextPassword(event.target.value)}
              />
            </label>
            <label className="field">
              <span>确认新密码</span>
              <input
                inputMode="numeric"
                maxLength={12}
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
              />
            </label>
            <button
              className="primary-button"
              type="button"
              onClick={handleChangePassword}
            >
              保存新密码
            </button>
          </div>
        ) : null}

        {message ? <p className="helper-text">{message}</p> : null}
      </section>
    </div>
  );
}

function HomePage() {
  const { snapshot } = useAppStore();

  return (
    <section className="stack">
      <PageBanner title={snapshot.settings.appTitle} />
      <section className="stats-row stats-row-wide">
        <MetricCard label="班级数量" value={String(snapshot.settings.classrooms.length)} />
        <MetricCard label="学生总数" value={String(snapshot.students.length)} />
      </section>
    </section>
  );
}

function ClassesPage() {
  const { snapshot, saveClassroom, deleteClassroom } = useAppStore();
  const [classForm, setClassForm] = useState({
    id: "",
    name: "",
    shortLabel: "",
    accent: CLASSROOM_ACCENTS[0]
  });
  const [feedback, setFeedback] = useState("");

  function resetClassForm() {
    setClassForm({
      id: "",
      name: "",
      shortLabel: "",
      accent:
        CLASSROOM_ACCENTS[
          snapshot.settings.classrooms.length % CLASSROOM_ACCENTS.length
        ]
    });
  }

  async function handleSaveClassroom() {
    if (!classForm.name.trim()) {
      setFeedback("请先填写班级名称。");
      return;
    }

    const result = await saveClassroom(classForm);
    setFeedback(result.message);

    if (result.classroomId) {
      resetClassForm();
    }
  }

  return (
    <section className="stack">
      <PageBanner title="总览" />

      <section className="panel">
        <div className="hero-inline">
          <h3>班级列表</h3>
          <span className="count-pill">{snapshot.settings.classrooms.length} 个班级</span>
        </div>

        <div className="class-grid">
          {snapshot.settings.classrooms.map((classroom) => {
            const students = snapshot.students.filter(
              (student) => student.classId === classroom.id
            );
            const activeAssignment = snapshot.assignments.find(
              (assignment) =>
                assignment.classId === classroom.id && assignment.active
            );

            return (
              <article className="class-card" key={classroom.id}>
                <div className="hero-inline">
                  <div className="class-card-head">
                    <div
                      className="class-chip"
                      style={{ background: classroom.accent }}
                    >
                      {classroom.shortLabel}
                    </div>
                    <div>
                      <h3>{classroom.name}</h3>
                      <p className="muted-copy">
                        {students.length} 位学生
                        {activeAssignment ? ` · ${activeAssignment.title}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="button-group compact class-card-actions">
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() =>
                        setClassForm({
                          id: classroom.id,
                          name: classroom.name,
                          shortLabel: classroom.shortLabel,
                          accent: classroom.accent
                        })
                      }
                    >
                      编辑
                    </button>
                    <button
                      className="danger-button"
                      type="button"
                      onClick={async () => {
                        const studentCount = snapshot.students.filter(
                          (student) => student.classId === classroom.id
                        ).length;
                        const assignmentCount = snapshot.assignments.filter(
                          (assignment) => assignment.classId === classroom.id
                        ).length;
                        const confirmMessage =
                          studentCount || assignmentCount
                            ? `删除 ${classroom.name} 将同时移除 ${studentCount} 位学生和 ${assignmentCount} 次作业记录，确定继续吗？`
                            : `确定删除 ${classroom.name}？`;

                        if (!window.confirm(confirmMessage)) {
                          return;
                        }

                        const result = await deleteClassroom(classroom.id);
                        setFeedback(result.message);
                        if (!result.ok) {
                          return;
                        }

                        if (classForm.id === classroom.id) {
                          resetClassForm();
                        }
                      }}
                    >
                      删除
                    </button>
                  </div>
                </div>

                <div className="button-group compact">
                  <NavLink
                    className="primary-button"
                    to={`/classes/${classroom.id}/students`}
                  >
                    名册管理
                  </NavLink>
                  <NavLink
                    className="secondary-button"
                    to={`/classes/${classroom.id}/assignments`}
                  >
                    作业档案
                  </NavLink>
                  {activeAssignment ? (
                    <NavLink
                      className="secondary-button"
                      to={`/classes/${classroom.id}/assignments/${activeAssignment.id}/scan`}
                    >
                      开始扫描
                    </NavLink>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <div className="hero-inline">
          <h3>{classForm.id ? "编辑班级" : "新增班级"}</h3>
          {classForm.id ? (
            <button className="ghost-button" type="button" onClick={resetClassForm}>
              取消
            </button>
          ) : null}
        </div>

        <div className="form-grid">
          <label className="field">
            <span>班级名称</span>
            <input
              placeholder="例如 高二A / 七年级1班"
              value={classForm.name}
              onChange={(event) =>
                setClassForm((current) => ({ ...current, name: event.target.value }))
              }
            />
          </label>
          <label className="field">
            <span>缩写</span>
            <input
              placeholder="例如 A / 1班"
              value={classForm.shortLabel}
              onChange={(event) =>
                setClassForm((current) => ({
                  ...current,
                  shortLabel: event.target.value
                }))
              }
            />
          </label>
        </div>

        <button className="primary-button" type="button" onClick={handleSaveClassroom}>
          {classForm.id ? "保存班级" : "新增班级"}
        </button>

        {feedback ? <p className="helper-text">{feedback}</p> : null}
      </section>
    </section>
  );
}

function RosterPage() {
  const { snapshot, saveStudent, importStudents, deleteStudent } = useAppStore();
  const params = useParams();
  const classId = resolveRouteClassroomId(
    snapshot.settings.classrooms,
    params.classId
  );
  const classroom = getClassroom(snapshot.settings.classrooms, classId);
  const [name, setName] = useState("");
  const [studentNo, setStudentNo] = useState("");
  const [nfcTagId, setNfcTagId] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const students = snapshot.students.filter((student) => student.classId === classId);

  function resetForm() {
    setName("");
    setStudentNo("");
    setNfcTagId("");
    setEditingId(null);
  }

  async function handleSave() {
    if (!name.trim() || !sanitizeStudentNo(studentNo)) {
      setFeedback("请完整填写姓名和学号。");
      return;
    }

    const message = await saveStudent({
      id: editingId ?? undefined,
      classId,
      name,
      studentNo,
      nfcTagId
    });
    setFeedback(message);
    resetForm();
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    const message = await importStudents(classId, file);
    setFeedback(message);
    event.target.value = "";
  }

  return (
    <section className="stack">
      <PageBanner eyebrow={classroom.name} title="名册管理" />

      <section className="panel">
        <div className="hero-inline">
          <h3>{editingId ? "编辑学生" : "新增学生"}</h3>
          {editingId ? (
            <button className="ghost-button" type="button" onClick={resetForm}>
              取消
            </button>
          ) : null}
        </div>

        <div className="form-grid">
          <label className="field">
            <span>姓名</span>
            <input
              placeholder="例如 王同学"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="field">
            <span>学号</span>
            <input
              inputMode="numeric"
              placeholder="例如 2301"
              value={studentNo}
              onChange={(event) => setStudentNo(event.target.value)}
            />
          </label>
        </div>

        <div className="form-grid">
          <label className="field">
            <span>NFC标签ID</span>
            <input
              placeholder="例如 CAT-001，可留空"
              value={nfcTagId}
              onChange={(event) => setNfcTagId(event.target.value)}
            />
          </label>
        </div>

        <div className="button-group">
          <button className="primary-button" type="button" onClick={handleSave}>
            {editingId ? "保存修改" : "加入名册"}
          </button>
          <label className="secondary-button upload-button">
            导入表格
            <input accept=".csv,.xlsx,.xls" type="file" onChange={handleImport} />
          </label>
        </div>

        <div className="button-group compact">
          <a className="secondary-button" download href={TEMPLATE_CSV_PATH}>
            下载 CSV 模板
          </a>
          <a className="secondary-button" download href={TEMPLATE_XLSX_PATH}>
            下载 XLSX 模板
          </a>
        </div>

        {feedback ? <p className="helper-text">{feedback}</p> : null}
      </section>

      <section className="panel">
        <div className="hero-inline">
          <h3>学生列表</h3>
          <span className="count-pill">{students.length} 人</span>
        </div>

        {students.length ? (
          <div className="list">
            {students.map((student) => {
              const activeAssignment = snapshot.assignments.find(
                (assignment) =>
                  assignment.classId === student.classId && assignment.active
              );
              const nfcUrl = buildNfcUrl(student.nfcSlug);

              return (
                <article className="list-item" key={student.id}>
                  <div>
                    <h4>{student.name}</h4>
                    <p className="muted-copy">
                      学号 {student.studentNo}
                      {student.nfcTagId ? ` · 标签 ${student.nfcTagId}` : ""}
                    </p>
                    <p className="micro-copy">
                      NFC 路由：{student.nfcSlug}
                      {activeAssignment ? " · 当前可直接收作业" : " · 需先设置当前作业"}
                    </p>
                  </div>

                  <div className="button-group compact">
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => {
                        setEditingId(student.id);
                        setName(student.name);
                        setStudentNo(student.studentNo);
                        setNfcTagId(student.nfcTagId || "");
                      }}
                    >
                      编辑
                    </button>
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={async () => {
                        if (navigator.clipboard?.writeText) {
                          await navigator.clipboard.writeText(nfcUrl);
                          setFeedback(`已复制 ${student.name} 的 NFC 链接。`);
                          return;
                        }

                        window.prompt("请手动复制 NFC 链接", nfcUrl);
                      }}
                    >
                      复制链接
                    </button>
                    <button
                      className="ghost-button"
                      type="button"
                      onClick={() => {
                        window.open(nfcUrl, "_blank", "noopener,noreferrer");
                      }}
                    >
                      打开
                    </button>
                    <button
                      className="danger-button"
                      type="button"
                      onClick={async () => {
                        if (!window.confirm(`删除 ${student.name}？`)) {
                          return;
                        }

                        await deleteStudent(student.id);
                        setFeedback(`${student.name} 已删除。`);
                      }}
                    >
                      删除
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="还没有学生数据"
            description="先手动录入一个学生，或直接导入班级模板。"
          />
        )}
      </section>
    </section>
  );
}

function AssignmentsPage() {
  const { snapshot, createAssignment, setActiveAssignment } = useAppStore();
  const navigate = useNavigate();
  const params = useParams();
  const classId = resolveRouteClassroomId(
    snapshot.settings.classrooms,
    params.classId
  );
  const classroom = getClassroom(snapshot.settings.classrooms, classId);
  const [date, setDate] = useState(toInputDate(new Date()));
  const [title, setTitle] = useState("");
  const assignments = snapshot.assignments.filter(
    (assignment) => assignment.classId === classId
  );

  async function handleCreate() {
    if (!date) {
      return;
    }

    const assignmentId = await createAssignment(
      classId,
      date,
      title || toAssignmentTitle(date)
    );
    setTitle("");
    navigate(`/classes/${classId}/assignments/${assignmentId}/scan`);
  }

  return (
    <section className="stack">
      <PageBanner eyebrow={classroom.name} title="作业档案" />

      <section className="panel">
        <h3>新建作业</h3>
        <div className="form-grid">
          <label className="field">
            <span>日期</span>
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </label>
          <label className="field">
            <span>标题</span>
            <input
              placeholder={toAssignmentTitle(date)}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
        </div>
        <button className="primary-button" type="button" onClick={handleCreate}>
          建立档案
        </button>
      </section>

      <section className="panel">
        <div className="hero-inline">
          <h3>历史档案</h3>
          <span className="count-pill">{assignments.length} 次</span>
        </div>

        {assignments.length ? (
          <div className="list">
            {assignments.map((assignment) => {
              const stats = assignmentStats(
                assignment,
                snapshot.students,
                snapshot.submissions
              );

              return (
                <article className="list-item" key={assignment.id}>
                  <div>
                    <div className="hero-inline compact-line">
                      <h4>{assignment.title}</h4>
                      {assignment.active ? (
                        <span className="status-pill">当前作业</span>
                      ) : null}
                    </div>
                    <p className="muted-copy">{formatDateLabel(assignment.date)}</p>
                    <p className="micro-copy">
                      已交 {stats.submitted}/{stats.total} · 平均分 {stats.averageScore}
                    </p>
                  </div>

                  <div className="button-group compact">
                    {assignment.active ? (
                      <NavLink
                        className="primary-button"
                        to={`/classes/${classId}/assignments/${assignment.id}/scan`}
                      >
                        开始扫描
                      </NavLink>
                    ) : (
                      <button
                        className="primary-button"
                        type="button"
                        onClick={async () => {
                          await setActiveAssignment(assignment.id);
                          navigate(
                            `/classes/${classId}/assignments/${assignment.id}/scan`
                          );
                        }}
                      >
                        设为当前
                      </button>
                    )}

                    <NavLink
                      className="secondary-button"
                      to={`/classes/${classId}/assignments/${assignment.id}`}
                    >
                      完整名单
                    </NavLink>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="还没有作业档案"
            description="先建立一次作业，再进入扫描页收作业。"
          />
        )}
      </section>
    </section>
  );
}

function AssignmentScanPage() {
  const { snapshot, setActiveAssignment } = useAppStore();
  const navigate = useNavigate();
  const params = useParams();
  const classId = resolveRouteClassroomId(
    snapshot.settings.classrooms,
    params.classId
  );
  const assignmentId = params.assignmentId ?? "";
  const classroom = getClassroom(snapshot.settings.classrooms, classId);
  const assignment = snapshot.assignments.find(
    (item) => item.id === assignmentId && item.classId === classId
  );

  if (!assignment) {
    return <Navigate replace to={`/classes/${classId}/assignments`} />;
  }

  const students = snapshot.students.filter((student) => student.classId === classId);
  const stats = assignmentStats(assignment, snapshot.students, snapshot.submissions);
  const recentScans = snapshot.submissions
    .filter(
      (submission) => submission.assignmentId === assignment.id && submission.submitted
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 6)
    .map((submission) => ({
      submission,
      student: snapshot.students.find((student) => student.id === submission.studentId)
    }))
    .filter((item): item is { submission: Submission; student: Student } => Boolean(item.student));

  const pendingStudents = students.filter((student) => {
    const submission = findSubmission(snapshot.submissions, assignment.id, student.id);
    return !submission?.submitted;
  });

  return (
    <section className="stack">
      <PageBanner
        eyebrow={classroom.name}
        title={assignment.title}
        description={formatDateLabel(assignment.date)}
      />

      {!assignment.active ? (
        <section className="panel notice-panel">
          <p className="eyebrow">Not Current</p>
          <h3>这不是当前 NFC 目标作业。</h3>
          <p className="muted-copy">
            只有当前作业会在 NFC 标签触发后自动记交。
          </p>
          <button
            className="primary-button"
            type="button"
            onClick={async () => {
              await setActiveAssignment(assignment.id);
            }}
          >
            设为当前作业
          </button>
        </section>
      ) : null}

      <section className="stats-row stats-row-wide">
        <MetricCard label="本次应交" value={String(stats.total)} />
        <MetricCard label="已交" value={String(stats.submitted)} />
        <MetricCard label="待交" value={String(stats.pending)} />
        <MetricCard label="平均分" value={stats.averageScore} />
      </section>

      <section className="panel">
        <div className="hero-inline">
          <div>
            <p className="eyebrow">iPhone 提示</p>
            <h3>推荐把 PWA 添加到主屏幕使用。</h3>
          </div>
        </div>
        <p className="muted-copy">
          iPhone 扫描 NFC 链接后，仍需点一次系统通知才能进入本页面。Safari、Chrome、Edge
          在 iPhone 上的 NFC 触发体验基本一致，主屏模式最顺手。
        </p>
        <div className="button-group compact">
          <NavLink className="secondary-button" to={`/classes/${classId}/assignments`}>
            作业档案
          </NavLink>
          <NavLink
            className="primary-button"
            to={`/classes/${classId}/assignments/${assignment.id}`}
          >
            打开完整名单
          </NavLink>
          <NavLink className="secondary-button" to={`/classes/${classId}/students`}>
            回到名册
          </NavLink>
        </div>
      </section>

      <section className="panel">
        <div className="hero-inline">
          <h3>最近扫描</h3>
          <span className="count-pill">{recentScans.length} 条</span>
        </div>

        {recentScans.length ? (
          <div className="list">
            {recentScans.map(({ submission, student }) => (
              <article className="list-item" key={submission.id}>
                <div className="hero-inline">
                  <div>
                    <h4>{student.name}</h4>
                    <p className="muted-copy">
                      学号 {student.studentNo}
                      {submission.score ? ` · 分数 ${submission.score}` : " · 待录分"}
                    </p>
                  </div>
                  <span className="status-pill">已交</span>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            title="还没有扫描记录"
            description="碰一下学生作业本上的 NFC 标签，记录会自动出现在这里。"
          />
        )}
      </section>

      <section className="panel">
        <div className="hero-inline">
          <h3>待交名单</h3>
          <span className="count-pill">{pendingStudents.length} 人</span>
        </div>

        {pendingStudents.length ? (
          <div className="student-chip-grid">
            {pendingStudents.slice(0, 12).map((student) => (
              <div className="student-chip" key={student.id}>
                <strong>{student.name}</strong>
                <span>学号 {student.studentNo}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="本次已全部收齐" description="可以去后台查看周/月/学年统计。" />
        )}
      </section>
    </section>
  );
}

function AssignmentDetailPage() {
  const { snapshot, updateSubmission } = useAppStore();
  const params = useParams();
  const classId = resolveRouteClassroomId(
    snapshot.settings.classrooms,
    params.classId
  );
  const classroom = getClassroom(snapshot.settings.classrooms, classId);
  const assignmentId = params.assignmentId ?? "";
  const assignment = snapshot.assignments.find((item) => item.id === assignmentId);
  const students = snapshot.students.filter((student) => student.classId === classId);

  if (!assignment) {
    return <Navigate replace to={`/classes/${classId}/assignments`} />;
  }

  const stats = assignmentStats(assignment, snapshot.students, snapshot.submissions);

  return (
    <section className="stack">
      <PageBanner
        eyebrow={classroom.name}
        title={assignment.title}
        description={formatDateLabel(assignment.date)}
      />

      <section className="stats-row">
        <MetricCard label="未交" value={String(stats.pending)} />
        <MetricCard label="平均分" value={String(stats.averageScore)} />
      </section>

      <section className="panel">
        <div className="hero-inline">
          <h3>交收名单</h3>
          <div className="button-group compact class-card-actions">
            <NavLink
              className="secondary-button"
              to={`/classes/${classId}/assignments`}
            >
              作业档案
            </NavLink>
            {assignment.active ? (
              <NavLink
                className="primary-button"
                to={`/classes/${classId}/assignments/${assignment.id}/scan`}
              >
                扫描页
              </NavLink>
            ) : null}
          </div>
        </div>

        {students.length ? (
          <div className="list">
            {students.map((student) => {
              const submission = ensureSubmission(
                snapshot.submissions,
                assignment.id,
                student.id
              );

              return (
                <article className="list-item dense" key={student.id}>
                  <div className="list-item-top">
                    <div>
                      <h4>{student.name}</h4>
                      <p className="muted-copy">
                        学号 {student.studentNo}
                        {student.nfcTagId ? ` · 标签 ${student.nfcTagId}` : ""}
                      </p>
                    </div>
                    <label className="toggle">
                      <input
                        checked={submission.submitted}
                        type="checkbox"
                        onChange={(event) =>
                          updateSubmission(assignment.id, student.id, {
                            submitted: event.target.checked
                          })
                        }
                      />
                      <span>{submission.submitted ? "已交" : "未交"}</span>
                    </label>
                  </div>

                  <div className="row-form">
                    <label className="field">
                      <span>分数</span>
                      <input
                        inputMode="decimal"
                        placeholder="留空可稍后补"
                        type="number"
                        value={submission.score}
                        onChange={(event) =>
                          updateSubmission(assignment.id, student.id, {
                            score: event.target.value,
                            submitted: submission.submitted || Boolean(event.target.value)
                          })
                        }
                      />
                    </label>
                    <a
                      className="secondary-button"
                      href={`/nfc/${student.nfcSlug}`}
                      rel="noreferrer"
                      target="_blank"
                    >
                      模拟 NFC
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="这个班还没有名册"
            description="先去名册页导入学生，再回来进行交收。"
          />
        )}
      </section>
    </section>
  );
}

function DashboardPage() {
  const { snapshot } = useAppStore();
  const [selectedClass, setSelectedClass] = useState<ClassId>(
    snapshot.settings.classrooms[0]?.id ?? ""
  );
  const [selectedRange, setSelectedRange] = useState<DashboardRange>("week");

  useEffect(() => {
    if (
      selectedClass &&
      snapshot.settings.classrooms.some((classroom) => classroom.id === selectedClass)
    ) {
      return;
    }

    setSelectedClass(snapshot.settings.classrooms[0]?.id ?? "");
  }, [selectedClass, snapshot.settings.classrooms]);

  const classroom = getClassroom(snapshot.settings.classrooms, selectedClass);
  const periodWindow = getDateWindow(selectedRange);
  const assignmentSummaries = getPeriodAssignmentSummaries(
    selectedClass,
    snapshot.assignments,
    snapshot.students,
    snapshot.submissions,
    periodWindow
  );
  const studentSummaries = getPeriodStudentSummaries(
    selectedClass,
    snapshot.assignments,
    snapshot.students,
    snapshot.submissions,
    periodWindow
  );

  const totalExpected = assignmentSummaries.reduce(
    (total, item) => total + item.total,
    0
  );
  const totalSubmitted = assignmentSummaries.reduce(
    (total, item) => total + item.submitted,
    0
  );
  const scoreValues = assignmentSummaries
    .map((item) => Number(item.averageScore))
    .filter((value) => Number.isFinite(value));
  const averageScore = scoreValues.length
    ? (
        scoreValues.reduce((sum, value) => sum + value, 0) / scoreValues.length
      ).toFixed(1)
    : "--";

  return (
    <section className="stack">
      <PageBanner
        title="后台"
        description={`${classroom?.name || "当前班级"} · ${periodWindow.label}`}
      />

      <section className="segment-control">
        {snapshot.settings.classrooms.map((item) => (
          <button
            className={`segment-button${item.id === selectedClass ? " is-active" : ""}`}
            key={item.id}
            type="button"
            onClick={() => setSelectedClass(item.id)}
          >
            {item.name}
          </button>
        ))}
      </section>

      <section className="segment-control range-control">
        {[
          { id: "week", label: "当周" },
          { id: "month", label: "当月" },
          { id: "school-year", label: "当学年" }
        ].map((item) => (
          <button
            className={`segment-button${item.id === selectedRange ? " is-active" : ""}`}
            key={item.id}
            type="button"
            onClick={() => setSelectedRange(item.id as DashboardRange)}
          >
            {item.label}
          </button>
        ))}
      </section>

      <section className="stats-row stats-row-wide">
        <MetricCard label="作业次数" value={String(assignmentSummaries.length)} />
        <MetricCard label="应交总人次" value={String(totalExpected)} />
        <MetricCard label="已交总人次" value={String(totalSubmitted)} />
        <MetricCard label="完成率" value={formatRate(totalSubmitted, totalExpected)} />
        <MetricCard label="平均分" value={averageScore} />
      </section>

      <section className="panel">
        <div className="hero-inline">
          <h3>期间作业明细</h3>
          <span className="count-pill">{assignmentSummaries.length} 条</span>
        </div>

        {assignmentSummaries.length ? (
          <div className="list">
            {assignmentSummaries.map((summary: PeriodAssignmentSummary) => (
              <article className="list-item" key={summary.assignment.id}>
                <div>
                  <div className="hero-inline compact-line">
                    <h4>{summary.assignment.title}</h4>
                    {summary.assignment.active ? (
                      <span className="status-pill">当前</span>
                    ) : null}
                  </div>
                  <p className="muted-copy">
                    {formatDateLabel(summary.assignment.date)}
                  </p>
                  <p className="micro-copy">
                    已交 {summary.submitted}/{summary.total} · 未交 {summary.pending}
                    {" · "}平均分 {summary.averageScore}
                  </p>
                </div>
                <NavLink
                  className="primary-button"
                  to={`/classes/${summary.assignment.classId}/assignments/${summary.assignment.id}`}
                >
                  打开记录
                </NavLink>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title="这个时段没有作业" description="换一个统计范围或先新增作业。" />
        )}
      </section>

      <section className="panel">
        <div className="hero-inline">
          <h3>学生期间汇总</h3>
          <span className="count-pill">{studentSummaries.length} 人</span>
        </div>

        {studentSummaries.length ? (
          <div className="list">
            {studentSummaries.map((summary: PeriodStudentSummary) => (
              <article className="list-item" key={summary.student.id}>
                <div>
                  <h4>{summary.student.name}</h4>
                  <p className="muted-copy">学号 {summary.student.studentNo}</p>
                  <p className="micro-copy">
                    应交 {summary.expected} · 已交 {summary.submitted} · 未交{" "}
                    {summary.missing} · 完成率 {summary.completionRate} · 平均分{" "}
                    {summary.averageScore}
                  </p>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title="暂无学生汇总" description="这个时间范围还没有形成班级统计。" />
        )}
      </section>

    </section>
  );
}

function SettingsPage() {
  const { snapshot, updateAppTitle, changePassword, clearBusinessData, logout } =
    useAppStore();
  const [titleDraft, setTitleDraft] = useState(snapshot.settings.appTitle);
  const [titleFeedback, setTitleFeedback] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordFeedback, setPasswordFeedback] = useState("");
  const [resetFeedback, setResetFeedback] = useState("");

  useEffect(() => {
    setTitleDraft(snapshot.settings.appTitle);
  }, [snapshot.settings.appTitle]);

  async function handleSaveTitle() {
    const message = await updateAppTitle(titleDraft);
    setTitleFeedback(message);
  }

  async function handleChangePassword() {
    if (nextPassword.length < 4) {
      setPasswordFeedback("新密码至少为 4 位。");
      return;
    }

    if (nextPassword !== confirmPassword) {
      setPasswordFeedback("两次输入的新密码不一致。");
      return;
    }

    const result = await changePassword(currentPassword, nextPassword);
    setPasswordFeedback(result);

    if (result.includes("成功")) {
      setCurrentPassword("");
      setNextPassword("");
      setConfirmPassword("");
    }
  }

  return (
    <section className="stack">
      <PageBanner title="设置" />

      <section className="panel">
        <h3>修改标题</h3>
        <label className="field">
          <span>标题</span>
          <input
            placeholder={DEFAULT_APP_TITLE}
            value={titleDraft}
            onChange={(event) => setTitleDraft(event.target.value)}
          />
        </label>
        <button className="primary-button" type="button" onClick={handleSaveTitle}>
          保存标题
        </button>
        {titleFeedback ? <p className="helper-text">{titleFeedback}</p> : null}
      </section>

      <section className="panel">
        <h3>修改密码</h3>
        <div className="settings-form">
          <label className="field">
            <span>当前密码</span>
            <input
              inputMode="numeric"
              maxLength={12}
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </label>
          <label className="field">
            <span>新密码</span>
            <input
              inputMode="numeric"
              maxLength={12}
              type="password"
              value={nextPassword}
              onChange={(event) => setNextPassword(event.target.value)}
            />
          </label>
          <label className="field">
            <span>确认新密码</span>
            <input
              inputMode="numeric"
              maxLength={12}
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </label>
        </div>
        <button className="primary-button" type="button" onClick={handleChangePassword}>
          保存新密码
        </button>
        {passwordFeedback ? <p className="helper-text">{passwordFeedback}</p> : null}
      </section>

      <section className="panel danger-panel">
        <h3>重设记录</h3>
        <p className="muted-copy">
          清空学生、作业和交收记录，保留班级、标题和密码。
        </p>
        <button
          className="danger-button"
          type="button"
          onClick={async () => {
            const confirmed = window.confirm(
              "确认清除所有业务数据？此操作会删除全部学生、作业和交收记录，且无法撤销。"
            );
            if (!confirmed) {
              return;
            }

            await clearBusinessData();
            setResetFeedback("所有业务数据已清空，设置项已保留。");
          }}
        >
          重设记录
        </button>
        {resetFeedback ? <p className="helper-text">{resetFeedback}</p> : null}
      </section>

      <section className="panel">
        <h3>退出</h3>
        <button className="secondary-button" type="button" onClick={logout}>
          退出登录
        </button>
      </section>
    </section>
  );
}

function NfcLandingPage() {
  const { snapshot, updateSubmission } = useAppStore();
  const navigate = useNavigate();
  const { slug } = useParams();
  const [status, setStatus] = useState("正在识别标签...");

  const student = snapshot.students.find((item) => item.nfcSlug === slug);
  const assignment = student
    ? snapshot.assignments.find(
        (item) => item.classId === student.classId && item.active
      )
    : undefined;
  const currentSubmission =
    student && assignment
      ? findSubmission(snapshot.submissions, assignment.id, student.id)
      : undefined;
  const [score, setScore] = useState(currentSubmission?.score || "");

  useEffect(() => {
    setScore(currentSubmission?.score || "");
  }, [currentSubmission?.score, assignment?.id, student?.id]);

  useEffect(() => {
    async function markSubmitted() {
      if (!student || !assignment || currentSubmission?.submitted) {
        if (currentSubmission?.submitted) {
          setStatus("已完成交收，请确认分数后继续扫描。");
        }
        return;
      }

      setStatus("已识别学生，正在完成交收。");
      await updateSubmission(assignment.id, student.id, { submitted: true });
      setStatus("已完成交收，请确认分数后继续扫描。");
    }

    void markSubmitted();
  }, [assignment, currentSubmission?.submitted, student, updateSubmission]);

  if (!student) {
    return (
      <div className="device-shell">
        <div className="app-chrome standalone-screen">
          <EmptyState
            title="未识别到标签"
            description="这个 NFC 链接没有对应学生，请检查贴片写入的地址。"
          />
        </div>
      </div>
    );
  }

  if (!assignment) {
    return (
      <div className="device-shell">
        <div className="app-chrome standalone-screen">
          <EmptyState
            title="当前没有作业档案"
            description={`请先为 ${getClassroom(snapshot.settings.classrooms, student.classId).name} 设置一个“当前作业”，再重新碰标签。`}
          />
        </div>
      </div>
    );
  }

  const resolvedStudent = student;
  const resolvedAssignment = assignment;

  async function saveScoreAndGo(path: string) {
    await updateSubmission(resolvedAssignment.id, resolvedStudent.id, {
      submitted: true,
      score
    });
    navigate(path);
  }

  return (
    <div className="device-shell">
      <div className="app-chrome standalone-screen">
        <section className="hero-card nfc-hero">
          <SuccessGlyph />
          <div className="hero-copy">
            <p className="eyebrow">
              {getClassroom(snapshot.settings.classrooms, student.classId).name}
            </p>
            <h2>{student.name}</h2>
            <p className="muted-copy">{status}</p>
          </div>
        </section>

        <section className="panel">
          <p className="eyebrow">当前作业</p>
          <h3>{assignment.title}</h3>
          <p className="muted-copy">{formatDateLabel(assignment.date)}</p>
          <label className="field">
            <span>分数</span>
            <input
              autoFocus
              inputMode="decimal"
              placeholder="确认分数后继续扫描"
              type="number"
              value={score}
              onChange={(event) => setScore(event.target.value)}
            />
          </label>
          <div className="button-group">
            <button
              className="primary-button"
              type="button"
              onClick={() =>
                saveScoreAndGo(
                  `/classes/${student.classId}/assignments/${assignment.id}/scan`
                )
              }
            >
              确定并继续扫描
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={() =>
                saveScoreAndGo(
                  `/classes/${student.classId}/assignments/${assignment.id}`
                )
              }
            >
              打开完整名单
            </button>
          </div>
          <button
            className="ghost-button text-button"
            type="button"
            onClick={() => navigate("/classes")}
          >
            返回总览
          </button>
        </section>
      </div>
    </div>
  );
}

function PageBanner(props: {
  eyebrow?: string;
  title: string;
  description?: string;
}) {
  return (
    <section className="panel page-header">
      {props.eyebrow ? <p className="eyebrow">{props.eyebrow}</p> : null}
      <h2>{props.title}</h2>
      {props.description ? <p className="muted-copy">{props.description}</p> : null}
    </section>
  );
}

function MetricCard(props: { label: string; value: string }) {
  return (
    <article className="metric-card">
      <span>{props.label}</span>
      <strong>{props.value}</strong>
    </article>
  );
}

function EmptyState(props: { title: string; description: string }) {
  return (
    <section className="empty-state">
      <div className="empty-icon" />
      <h3>{props.title}</h3>
      <p className="muted-copy">{props.description}</p>
    </section>
  );
}

function HeroGlyph() {
  return (
    <svg className="hero-glyph" viewBox="0 0 240 240" aria-hidden="true">
      <defs>
        <linearGradient id="hero-core" x1="0%" x2="100%" y1="0%" y2="100%">
          <stop offset="0%" stopColor="#173c3e" />
          <stop offset="100%" stopColor="#c47b49" />
        </linearGradient>
      </defs>
      <circle className="orbit orbit-one" cx="120" cy="120" r="92" />
      <circle className="orbit orbit-two" cx="120" cy="120" r="62" />
      <rect
        x="74"
        y="72"
        width="92"
        height="96"
        rx="24"
        fill="url(#hero-core)"
      />
      <path d="M94 106H146" stroke="#f9f4ec" strokeLinecap="round" strokeWidth="10" />
      <path
        d="M94 132H146"
        stroke="#f9f4ec"
        opacity="0.62"
        strokeLinecap="round"
        strokeWidth="10"
      />
      <circle cx="120" cy="172" fill="#c47b49" r="28" />
      <path
        d="M108 171L117 180L134 163"
        stroke="#fff8f0"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="9"
      />
    </svg>
  );
}

function SuccessGlyph() {
  return (
    <svg className="success-glyph" viewBox="0 0 160 160" aria-hidden="true">
      <circle cx="80" cy="80" fill="#173c3e" opacity="0.1" r="70" />
      <circle cx="80" cy="80" fill="#173c3e" opacity="0.18" r="52" />
      <circle cx="80" cy="80" fill="#c47b49" r="36" />
      <path
        d="M65 79L76 91L98 68"
        stroke="#fff8f0"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="10"
      />
    </svg>
  );
}

export default function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [authenticated, setAuthenticated] = useState(
    () => localStorage.getItem(SESSION_KEY) === "true"
  );
  const snapshotRef = useRef<AppSnapshot | null>(null);

  useEffect(() => {
    snapshotRef.current = snapshot;
  }, [snapshot]);

  useEffect(() => {
    async function load() {
      await bootstrapDb();
      const initialSnapshot = await readAppSnapshot();
      snapshotRef.current = initialSnapshot;
      startTransition(() => setSnapshot(initialSnapshot));
    }

    void load();
  }, []);

  async function commit(nextSnapshot: AppSnapshot) {
    snapshotRef.current = nextSnapshot;
    startTransition(() => setSnapshot(nextSnapshot));
    await writeAppSnapshot(nextSnapshot);
  }

  function login(password: string) {
    if (!snapshotRef.current) {
      return false;
    }

    if (snapshotRef.current.settings.password !== password) {
      return false;
    }

    localStorage.setItem(SESSION_KEY, "true");
    setAuthenticated(true);
    return true;
  }

  function logout() {
    localStorage.removeItem(SESSION_KEY);
    setAuthenticated(false);
  }

  async function changePassword(currentPassword: string, nextPassword: string) {
    const current = snapshotRef.current;
    if (!current) {
      return "系统尚未完成初始化。";
    }

    if (current.settings.password !== currentPassword) {
      return "当前密码不正确。";
    }

    await commit({
      ...current,
      settings: {
        ...current.settings,
        password: nextPassword
      }
    });

    return "密码修改成功。";
  }

  async function updateAppTitle(title: string) {
    const current = snapshotRef.current;
    if (!current) {
      return "系统尚未完成初始化。";
    }

    const nextTitle = title.trim() || DEFAULT_APP_TITLE;
    await commit({
      ...current,
      settings: {
        ...current.settings,
        appTitle: nextTitle
      }
    });

    return "标题已保存。";
  }

  async function saveClassroom(draft: ClassroomDraft): Promise<SaveClassroomResult> {
    const current = snapshotRef.current;
    if (!current) {
      return { message: "系统尚未完成初始化。" };
    }

    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      return { message: "请先填写班级名称。" };
    }

    const duplicateName = current.settings.classrooms.find(
      (classroom) =>
        classroom.name === trimmedName && classroom.id !== draft.id
    );
    if (duplicateName) {
      return { message: "班级名称已存在，请换一个名称。" };
    }

    const existing = draft.id
      ? current.settings.classrooms.find((item) => item.id === draft.id)
      : undefined;
    const result = upsertClassroomList(current.settings.classrooms, {
      ...draft,
      name: trimmedName
    });
    const classrooms = existing
      ? current.settings.classrooms.map((item) =>
          item.id === result.classroom.id ? result.classroom : item
        )
      : current.settings.classrooms.concat(result.classroom);

    await commit({
      ...current,
      settings: {
        ...current.settings,
        classrooms
      }
    });

    return {
      message: existing ? "班级已更新。" : "班级已新增。",
      classroomId: result.classroom.id
    };
  }

  async function deleteClassroom(classroomId: string): Promise<DeleteClassroomResult> {
    const current = snapshotRef.current;
    if (!current) {
      return { ok: false, message: "系统尚未完成初始化。" };
    }

    if (current.settings.classrooms.length <= 1) {
      return { ok: false, message: "至少保留一个班级，不能全部删除。" };
    }

    const classroom = current.settings.classrooms.find(
      (item) => item.id === classroomId
    );
    if (!classroom) {
      return { ok: false, message: "未找到这个班级。" };
    }

    const removedStudentIds = current.students
      .filter((student) => student.classId === classroomId)
      .map((student) => student.id);
    const removedAssignmentIds = current.assignments
      .filter((assignment) => assignment.classId === classroomId)
      .map((assignment) => assignment.id);

    await commit({
      settings: {
        ...current.settings,
        classrooms: current.settings.classrooms.filter(
          (item) => item.id !== classroomId
        )
      },
      students: current.students.filter((student) => student.classId !== classroomId),
      assignments: current.assignments.filter(
        (assignment) => assignment.classId !== classroomId
      ),
      submissions: current.submissions.filter(
        (submission) =>
          !removedStudentIds.includes(submission.studentId) &&
          !removedAssignmentIds.includes(submission.assignmentId)
      )
    });

    return { ok: true, message: `${classroom.name} 已删除。` };
  }

  async function saveStudent(draft: StudentDraft) {
    const current = snapshotRef.current;
    if (!current) {
      return "系统尚未完成初始化。";
    }

    const duplicated = current.students.find(
      (student) =>
        student.classId === draft.classId &&
        student.studentNo === sanitizeStudentNo(draft.studentNo) &&
        student.id !== draft.id
    );

    const nextStudentList = upsertStudentList(
      current.students,
      duplicated
        ? {
            ...draft,
            id: duplicated.id
          }
        : draft
    );

    await commit({ ...current, students: nextStudentList });
    return duplicated || draft.id ? "学生信息已更新。" : "学生已加入名册。";
  }

  async function importStudents(classId: ClassId, file: File) {
    const current = snapshotRef.current;
    if (!current) {
      return "系统尚未完成初始化。";
    }

    const extension = file.name.split(".").pop()?.toLowerCase();
    let rows: Record<string, unknown>[] = [];

    if (extension === "csv") {
      const text = new TextDecoder("utf-8").decode(await file.arrayBuffer());
      rows = parseCsvRows(text);
    } else {
      const { read, utils } = await import("xlsx");
      const workbook = read(await file.arrayBuffer(), { type: "array" });
      const worksheet = workbook.Sheets[workbook.SheetNames[0]];
      rows = utils.sheet_to_json<Record<string, unknown>>(worksheet, {
        defval: ""
      });
    }

    let nextStudents = current.students;
    let inserted = 0;
    let updated = 0;
    const skippedReasons: string[] = [];

    rows.forEach((row, index) => {
      const lineNumber = index + 2;
      const name = String(
        row["姓名"] || row["name"] || row["Name"] || row["学生姓名"] || ""
      ).trim();
      const studentNo = sanitizeStudentNo(
        String(row["学号"] || row["studentNo"] || row["学籍号"] || row["编号"] || "")
      );
      const rawClassValue = String(
        row["班级"] || row["class"] || row["Class"] || ""
      ).trim();
      const rowClassId = rawClassValue
        ? resolveClassroomId(current.settings.classrooms, rawClassValue)
        : classId;
      const nfcTagId = sanitizeTagId(
        String(
          row["NFC标签ID(可空)"] ||
            row["NFC标签ID"] ||
            row["nfcTagId"] ||
            row["标签ID"] ||
            ""
        )
      );

      if (!name) {
        skippedReasons.push(`第 ${lineNumber} 行缺少姓名`);
        return;
      }

      if (!studentNo) {
        skippedReasons.push(`第 ${lineNumber} 行缺少学号`);
        return;
      }

      if (!rowClassId) {
        skippedReasons.push(`第 ${lineNumber} 行班级未匹配到现有班级`);
        return;
      }

      const existing = nextStudents.find(
        (student) =>
          student.classId === rowClassId && student.studentNo === studentNo
      );

      nextStudents = upsertStudentList(nextStudents, {
        id: existing?.id,
        classId: rowClassId,
        name,
        studentNo,
        nfcTagId
      });

      if (existing) {
        updated += 1;
      } else {
        inserted += 1;
      }
    });

    await commit({ ...current, students: nextStudents });

    const skipped = skippedReasons.length;
    const sampleReason = skippedReasons.slice(0, 3).join("；");
    return skipped
      ? `导入完成：新增 ${inserted} 人，更新 ${updated} 人，跳过 ${skipped} 行。示例：${sampleReason}`
      : `导入完成：新增 ${inserted} 人，更新 ${updated} 人。`;
  }

  async function deleteStudent(studentId: string) {
    const current = snapshotRef.current;
    if (!current) {
      return;
    }

    await commit({
      ...current,
      students: current.students.filter((student) => student.id !== studentId),
      submissions: current.submissions.filter(
        (submission) => submission.studentId !== studentId
      )
    });
  }

  async function createAssignment(classId: ClassId, date: string, title: string) {
    const current = snapshotRef.current;
    if (!current) {
      return "";
    }

    const nextAssignment = createAssignmentRecord(classId, date, title);
    const now = new Date().toISOString();
    const nextAssignments = current.assignments
      .map((assignment) =>
        assignment.classId === classId
          ? { ...assignment, active: false, updatedAt: now }
          : assignment
      )
      .concat(nextAssignment)
      .sort((left, right) => right.date.localeCompare(left.date));

    await commit({
      ...current,
      assignments: nextAssignments
    });

    return nextAssignment.id;
  }

  async function setActiveAssignment(assignmentId: string) {
    const current = snapshotRef.current;
    if (!current) {
      return;
    }

    const target = current.assignments.find((assignment) => assignment.id === assignmentId);
    if (!target) {
      return;
    }

    const now = new Date().toISOString();
    await commit({
      ...current,
      assignments: current.assignments.map((assignment) =>
        assignment.classId === target.classId
          ? {
              ...assignment,
              active: assignment.id === assignmentId,
              updatedAt: now
            }
          : assignment
      )
    });
  }

  async function updateSubmission(
    assignmentId: string,
    studentId: string,
    patch: Partial<Submission>
  ) {
    const current = snapshotRef.current;
    if (!current) {
      return;
    }

    const existing = ensureSubmission(current.submissions, assignmentId, studentId);
    const nextSubmission: Submission = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString()
    };

    await commit({
      ...current,
      submissions: [
        ...current.submissions.filter((submission) => submission.id !== existing.id),
        nextSubmission
      ]
    });
  }

  async function clearBusinessData() {
    const current = snapshotRef.current;
    if (!current) {
      return;
    }

    await commit({
      ...current,
      students: [],
      assignments: [],
      submissions: []
    });
  }

  const contextValue = useMemo<StoreValue | null>(() => {
    if (!snapshot) {
      return null;
    }

    return {
      snapshot,
      authenticated,
      login,
      logout,
      changePassword,
      updateAppTitle,
      saveClassroom,
      deleteClassroom,
      saveStudent,
      importStudents,
      deleteStudent,
      createAssignment,
      setActiveAssignment,
      updateSubmission,
      clearBusinessData
    };
  }, [authenticated, snapshot]);

  if (!contextValue) {
    return (
      <div className="device-shell">
        <div className="app-chrome loading-screen">
          <HeroGlyph />
          <p className="muted-copy">正在加载本地数据...</p>
        </div>
      </div>
    );
  }

  return (
    <AppContext.Provider value={contextValue}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route index element={<Navigate replace to="/home" />} />
            <Route path="/home" element={<HomePage />} />
            <Route path="/classes" element={<ClassesPage />} />
            <Route path="/classes/:classId/students" element={<RosterPage />} />
            <Route path="/classes/:classId/assignments" element={<AssignmentsPage />} />
            <Route
              path="/classes/:classId/assignments/:assignmentId"
              element={<AssignmentDetailPage />}
            />
            <Route
              path="/classes/:classId/assignments/:assignmentId/scan"
              element={<AssignmentScanPage />}
            />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
          <Route path="/nfc/:slug" element={<NfcLandingPage />} />
        </Route>
        <Route path="*" element={<Navigate replace to="/home" />} />
      </Routes>
    </AppContext.Provider>
  );
}
