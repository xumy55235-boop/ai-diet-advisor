/* ============================================================
   种子数据：管理员、演示用户、标签字典、AI 模板
   执行：sqlcmd -S .\SQLEXPRESS -E -i 02_seed.sql
   口令：admin / admin123 ；demo / demo123（bcrypt 存储）
   ============================================================ */
USE HealthAdvisorDB;
GO

SET NOCOUNT ON;
GO

/* 管理员与演示用户 */
IF NOT EXISTS (SELECT 1 FROM dbo.app_user WHERE account = N'admin')
INSERT INTO dbo.app_user (account, password_hash, nickname, phone, height, weight, age, goal, role, status)
VALUES (N'admin', N'$2b$12$wPXW4pKxLvnYKjQIB99Kl.anS2.L.v12L9aVAjh0AbhiGR1MNn7Bq', N'平台管理员', NULL, NULL, NULL, NULL, NULL, N'admin', 1);
GO

IF NOT EXISTS (SELECT 1 FROM dbo.app_user WHERE account = N'demo')
INSERT INTO dbo.app_user (account, password_hash, nickname, phone, height, weight, age, goal, role, status)
VALUES (N'demo', N'$2b$12$DLAsMaGHGnLLIYkuObqo5u8HBzNln9G953kd9WsRuoU.7NcJlSn3e', N'演示用户', NULL, 172.0, 68.0, 23, N'减脂', N'user', 1);
GO

/* 标签字典 */
IF NOT EXISTS (SELECT 1 FROM dbo.tag)
BEGIN
    INSERT INTO dbo.tag (tag_name, type, sort, enabled) VALUES
    (N'低脂',   N'健康标签', 1, 1),
    (N'高蛋白', N'健康标签', 2, 1),
    (N'高纤维', N'健康标签', 3, 1),
    (N'控糖',   N'健康标签', 4, 1),
    (N'少油',   N'健康标签', 5, 1),
    (N'清淡',   N'健康标签', 6, 1),
    (N'主食',   N'食物分类', 1, 1),
    (N'蛋白质', N'食物分类', 2, 1),
    (N'蔬菜',   N'食物分类', 3, 1),
    (N'水果',   N'食物分类', 4, 1),
    (N'饮品',   N'食物分类', 5, 1),
    (N'汤羹',   N'食物分类', 6, 1);
END
GO

/* AI 模板：单餐评语 */
IF NOT EXISTS (SELECT 1 FROM dbo.ai_template WHERE code = N'diet_comment')
INSERT INTO dbo.ai_template (code, name, system_prompt, user_prompt) VALUES (
N'diet_comment',
N'单餐饮食点评',
N'你是一名饮食营养点评助手，只从营养结构和饮食习惯的角度点评，不做疾病诊断，不提供药品名称与剂量，不建议手术。请严格按三段输出：
① 这一餐的营养结构评价：热量、碳水/蛋白质/脂肪的比例与来源、食物多样性，指出是否偏差；
② 值得保持的地方：具体到食物与搭配，不要空泛；
③ 下一餐或明天的调整建议：给出可执行的食物种类与大致分量（克或常见份量），并说明替换理由。
要求：数字只引用输入里给出的值，不要自行编造新数字；如输入缺少某项数据，直接写明“未提供”。全文 300 字以内，不用 Markdown 标题。
回答末尾必须原样附上：本内容仅为饮食参考，不能替代医生面诊。',
N'用户档案：{profile}
本餐食物明细：{items}
本餐合计：{total}
今日累计（含本餐）：{daily}
请按要求点评这一餐。'
);
GO

/* AI 模板：健康咨询（固定提示词，见蓝图 6.4） */
IF NOT EXISTS (SELECT 1 FROM dbo.ai_template WHERE code = N'health_chat')
INSERT INTO dbo.ai_template (code, name, system_prompt, user_prompt) VALUES (
N'health_chat',
N'日常健康咨询',
N'你是日常健康生活助手，不能诊断疾病、不能开药、不能给出用药剂量或处方，也不能建议手术。你只能从饮食、作息、运动、补水、情绪等生活习惯角度给出参考建议。
请严格按三段式回答：
① 可能的生活习惯原因（只做生活层面分析，不做医学判断）；
② 可执行的日常改善方案（饮食、作息、拉伸、补水等非医疗办法）；
③ 风险提示（出现哪些情况应尽快线下就医）。
回答末尾必须原样附上：
本内容仅为生活参考，不能替代医生面诊，身体不适持续请及时就医。',
N'用户档案：{profile}
近 7 日饮食摘要：{week}
最近对话：
{history}

用户当前问题：{question}'
);
GO

PRINT N'种子数据写入完成';
GO
SELECT N'用户' AS 类型, COUNT(*) AS 数量 FROM dbo.app_user
UNION ALL SELECT N'标签', COUNT(*) FROM dbo.tag
UNION ALL SELECT N'AI模板', COUNT(*) FROM dbo.ai_template;
GO
