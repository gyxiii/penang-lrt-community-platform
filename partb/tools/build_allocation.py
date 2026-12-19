"""One-page Part B task allocation sheet for the four members."""
import os

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

OUT = r"C:\Users\gyixu\Documents\deepseek-harness\default-workspace\penang-lrt\partb\docs\CMT322_PartB_任务分配.docx"

INK = RGBColor(0x0F, 0x2C, 0x3A)
TEAL = RGBColor(0x11, 0x6B, 0x70)


def set_cn_font(run, name="微软雅黑", size=10.5, bold=False, color=None):
    run.font.name = name
    run.font.size = Pt(size)
    run.bold = bold
    if color is not None:
        run.font.color.rgb = color
    rPr = run._element.get_or_add_rPr()
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.append(rFonts)
    rFonts.set(qn("w:eastAsia"), name)
    rFonts.set(qn("w:ascii"), name)
    rFonts.set(qn("w:hAnsi"), name)


def shade(cell, color):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:fill"), color)
    tcPr.append(shd)


def heading(doc, text, size=13):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(12)
    p.paragraph_format.space_after = Pt(4)
    run = p.add_run(text)
    set_cn_font(run, size=size, bold=True, color=INK)
    return p


def para(doc, text, size=10.5):
    p = doc.add_paragraph()
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.line_spacing = 1.25
    run = p.add_run(text)
    set_cn_font(run, size=size)
    return p


def bullets(doc, items):
    for item in items:
        p = doc.add_paragraph(style="List Bullet")
        p.paragraph_format.space_after = Pt(2)
        run = p.add_run(item)
        set_cn_font(run, size=10)


def table(doc, headers, rows, widths):
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for cell, text in zip(t.rows[0].cells, headers):
        cell.text = ""
        p = cell.paragraphs[0]
        p.paragraph_format.space_after = Pt(0)
        set_cn_font(p.add_run(text), size=9.5, bold=True, color=INK)
        shade(cell, "E6EFEE")
    for row in rows:
        cells = t.add_row().cells
        for cell, text in zip(cells, row):
            cell.text = ""
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.1
            set_cn_font(p.add_run(text), size=9)
    for row in t.rows:
        for cell, width in zip(row.cells, widths):
            cell.width = Cm(width)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


doc = Document()
section = doc.sections[0]
section.page_width = Cm(21.0)
section.page_height = Cm(29.7)
section.top_margin = Cm(1.8)
section.bottom_margin = Cm(1.8)
section.left_margin = Cm(1.8)
section.right_margin = Cm(1.8)

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
set_cn_font(p.add_run("CMT322 Part B｜四人任务分配"), size=17, bold=True, color=INK)

p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
set_cn_font(p.add_run("MutiaraChat — Penang LRT 社区信息与反馈平台　|　2026/12/11 – 12/17"), size=10, color=TEAL)

heading(doc, "0  当前进度（决定分工的前提）")
para(doc, "代码和报告初稿已经完成：Node + SQLite 全栈版本可运行（http://127.0.0.1:8100），报告 21 页、"
          "格式已按 TNR 11pt / 1.5 倍行距排好、目录页码已对齐。所以四个人的任务不是“从零各写一块”，而是各认领一部分去读透、验证、补证据，并在答辩和视频里负责讲。)

heading(doc, "1  报告章节归属（各人对自己的章节负最终责任）")
table(doc,
      ["成员", "负责章节", "必须核对的内容"],
      [
          ["M1", "1.1–1.3、1.5–1.6、封面、目录、References",
           "背景与利益相关者是否与实际功能对得上；sitemap/wireframe 的页面名与代码一致"],
          ["M2", "1.4 ERD、2.1 权限矩阵、2.3 技术栈",
           "ERD 的每个字段都能在 lib/db.js 找到；权限矩阵与 server.js 的 requireRole 一致"],
          ["M3", "2.2 反馈流程、4.1–4.3 会话管理",
           "流程五步能在页面上真实走通；文中代码与 server.js / lib/security.js 逐行对得上"],
          ["M4", "3.1–3.4 架构与部署、5.1–5.5 安全、6.6 测试、7 结论",
           "安全五项每条都能指出代码位置；UAT 与自动化测试数字一致（12 / 17）"],
      ],
      [1.6, 6.4, 9.4])

heading(doc, "2  代码模块归属（出问题找谁）")
table(doc,
      ["成员", "文件", "说明"],
      [
          ["M1", "index.html、announcements.html、announcement-detail.html、js/app.js、css/",
           "公告列表/详情/筛选、公共版式"],
          ["M2", "map.html、js/map.js、lib/db.js（locations / announcements 查询）",
           "示意图与地点联动、公告数据查询"],
          ["M3", "feedback.html、feedback-success.html、tracking.html、js/feedback-pages.js、lib/validate.js",
           "提交、收据、编号查询、字段校验"],
          ["M4", "server.js、lib/security.js、admin.html、js/admin.js、Dockerfile、render.yaml",
           "路由/会话/CSRF/RBAC、后台、部署"],
      ],
      [1.6, 8.6, 7.2])

heading(doc, "3  演示视频分工（Part B 占 8%，建议总长 9–10 分钟）")
table(doc,
      ["顺序", "成员", "时长", "演示内容", "必须说清的一句话"],
      [
          ["1", "M1", "1:30", "首页 → 公告列表 → 关键词/区域筛选 → 详情",
           "公告来自数据库，筛选是服务端做的"],
          ["2", "M2", "2:00", "影响地图 → 点标记 → 关联公告 → 跳详情",
           "地图上的每个点都对应数据库里的 location 和 notice"],
          ["3", "M3", "2:30", "提交表单（先故意填错）→ 提交成功 → 收据 → 用编号查询",
           "校验前后端各做一遍，编号是服务端生成的公开标识"],
          ["4", "M4", "3:00", "未登录访问后台被拦截 → 登录 → 队列 → 改状态 → 回到追踪页看到更新；再讲 CSP/CSRF",
           "后台页面和接口两层都拦，改状态会写历史记录和审计日志"],
          ["5", "全员", "0:30", "总结 + 部署地址",
           "（M4 收尾，其他人点头说一句各自模块）"],
      ],
      [1.2, 1.6, 1.4, 7.6, 5.6])

heading(doc, "4  七日清单（每人每天 1–2 小时即可）")
table(doc,
      ["日期", "谁", "做什么", "交付/验收"],
      [
          ["12/11 五", "M1", "填封面：四人姓名、学号、提交日期；补 References 末条", "封面无占位符"],
          ["12/11 五", "M4", "部署到 Render（根目录 partb，设 SECURE_COOKIE=1），拿到公网 URL", "手机 4G 能打开"],
          ["12/12 六", "各人", "读自己负责的报告章节 + 对应代码，标出 3 处想改的地方", "在群里发修改清单"],
          ["12/13 日", "M2+M3", "按清单改报告措辞；确认 ERD 字段、权限矩阵与代码一致", "报告二稿"],
          ["12/14 一", "M1", "用公网 URL 重截 6 张图，替换报告里的本地截图", "截图地址栏可见域名"],
          ["12/15 二", "全员", "各自练自己那段（对着计时器），M4 统稿", "每人一遍不超时"],
          ["12/16 三", "全员", "录视频：一人一段，最后拼接；检查声音和光标", "9–10 分钟成片"],
          ["12/17 四", "M4", "交报告 PDF + 视频链接；确认文件名学号规范", "提交完成"],
      ],
      [2.0, 1.8, 8.6, 5.0])

heading(doc, "5  答辩/提问分工（老师问谁谁答）")
table(doc,
      ["可能的问题", "谁答", "要点"],
      [
          ["为什么不用框架 / 为什么用 SQLite", "M4", "零依赖便于审阅；SQLite 满足单机演示，生产换 Postgres"],
          ["会话怎么防伪造", "M3", "服务端 session 表 + HttpOnly Cookie；登出即删行"],
          ["CSRF 具体怎么挡", "M4", "双提交令牌 + Origin 校验，贴 guardUnsafe 那几行"],
          ["密码怎么存", "M3", "scrypt + 每用户随机盐 + timingSafeEqual"],
          ["编号会不会被猜到", "M3", "6 位随机字母数字（去易混字符），且不含个人信息"],
          ["数据库有几张表、关系如何", "M2", "7 张表，画 ERD：users→sessions、locations→announcements、feedback→history"],
          ["公告数据从哪来", "M1", "种子数据，明确标注为虚构；接真实数据要官方接口"],
      ],
      [6.2, 1.6, 9.6])

heading(doc, "6  三条硬规则")
bullets(doc, [
    "报告里出现的每一个数字（12 条 UAT、17 项自动化测试、7 张表）都要能当场指出依据，不要背不下来。",
    "视频里只说“演示数据 / 虚构”，不要说成真实 LRT 公告——这是老师明确在 Rubric 里看的诚信点。",
    "谁负责的章节被改了，改动要在群里说一声；报告只保留一个最新版本，避免交上去的是旧稿。",
])

doc.save(OUT)
print("saved", OUT)
