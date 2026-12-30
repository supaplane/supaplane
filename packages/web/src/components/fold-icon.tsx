import panel from "../assets/fold/9aedd.svg";
import inspection from "../assets/fold/722dd.svg";
import chat from "../assets/fold/000ea.svg";
import work from "../assets/fold/bc035.svg";
import home from "../assets/fold/6f630.svg";
import plus from "../assets/fold/7a006.svg";
import chevron from "../assets/fold/fd10d.svg";
import settings from "../assets/fold/d294c.svg";
import changes from "../assets/fold/6c40c.svg";
import agent from "../assets/fold/d673c.svg";
import branch from "../assets/fold/c0d7e.svg";
import file from "../assets/fold/211e4.svg";
import model from "../assets/fold/f1b7b.svg";
import mode from "../assets/fold/9d1bf.svg";
import issue from "../assets/fold/32077.svg";
import attachment from "../assets/fold/581f2.svg";
import voice from "../assets/fold/2a40c.svg";
import send from "../assets/fold/bdd5f.svg";
import history from "../assets/fold/389e3.svg";
import activities from "../assets/fold/activities.svg";
import archive from "../assets/fold/archive.svg";
import bottom from "../assets/fold/bottom.svg";
import maximize from "../assets/fold/maximize.svg";
import search from "../assets/fold/search.svg";
import stats from "../assets/fold/stats.svg";
import tasks from "../assets/fold/tasks.svg";

const ICONS = {
  activities,
  archive,
  bottom,
  maximize,
  search,
  stats,
  tasks,
  panel,
  inspection,
  chat,
  work,
  home,
  plus,
  chevron,
  settings,
  changes,
  agent,
  branch,
  file,
  model,
  mode,
  issue,
  attachment,
  voice,
  send,
  history,
};

export function FoldIcon({ name }: { name: keyof typeof ICONS }) {
  return (
    <span className="fold-icon" style={{ maskImage: `url("${ICONS[name]}")` }} aria-hidden="true" />
  );
}
