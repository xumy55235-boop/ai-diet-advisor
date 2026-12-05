/* ============================================================
   HealthAdvisorDB 建库脚本（SQL Server / SSMS）
   执行方式：sqlcmd -S .\SQLEXPRESS -E -i 01_schema.sql
   说明：只建库、表、约束、索引；后端不自动建表。
   ============================================================ */
IF DB_ID(N'HealthAdvisorDB') IS NULL
BEGIN
    CREATE DATABASE HealthAdvisorDB;
END
GO
USE HealthAdvisorDB;
GO

/* 依赖顺序：先删子表 */
IF OBJECT_ID(N'dbo.food_ai_comment', N'U') IS NOT NULL DROP TABLE dbo.food_ai_comment;
IF OBJECT_ID(N'dbo.food_record', N'U') IS NOT NULL DROP TABLE dbo.food_record;
IF OBJECT_ID(N'dbo.health_chat_msg', N'U') IS NOT NULL DROP TABLE dbo.health_chat_msg;
IF OBJECT_ID(N'dbo.health_chat_session', N'U') IS NOT NULL DROP TABLE dbo.health_chat_session;
IF OBJECT_ID(N'dbo.collect', N'U') IS NOT NULL DROP TABLE dbo.collect;
IF OBJECT_ID(N'dbo.feedback', N'U') IS NOT NULL DROP TABLE dbo.feedback;
IF OBJECT_ID(N'dbo.ai_template', N'U') IS NOT NULL DROP TABLE dbo.ai_template;
IF OBJECT_ID(N'dbo.tag', N'U') IS NOT NULL DROP TABLE dbo.tag;
IF OBJECT_ID(N'dbo.app_user', N'U') IS NOT NULL DROP TABLE dbo.app_user;
GO

/* 1. 用户 */
CREATE TABLE dbo.app_user (
    id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_app_user PRIMARY KEY,
    account       NVARCHAR(50)  NOT NULL,
    password_hash NVARCHAR(200) NOT NULL,
    nickname      NVARCHAR(50)  NOT NULL,
    phone         NVARCHAR(20)  NULL,
    height        DECIMAL(5,1)  NULL,
    weight        DECIMAL(5,1)  NULL,
    age           INT           NULL,
    goal          NVARCHAR(10)  NULL,
    role          NVARCHAR(10)  NOT NULL CONSTRAINT DF_user_role DEFAULT N'user',
    status        TINYINT       NOT NULL CONSTRAINT DF_user_status DEFAULT 1,
    created_at    DATETIME2     NOT NULL CONSTRAINT DF_user_created DEFAULT SYSDATETIME(),
    CONSTRAINT CK_user_goal   CHECK (goal IS NULL OR goal IN (N'减脂', N'增肌', N'维持')),
    CONSTRAINT CK_user_role   CHECK (role IN (N'user', N'admin')),
    CONSTRAINT CK_user_age    CHECK (age IS NULL OR (age BETWEEN 10 AND 120)),
    CONSTRAINT CK_user_status CHECK (status IN (0, 1))
);
GO
CREATE UNIQUE INDEX UX_user_account ON dbo.app_user(account);
GO

/* 2. 饮食记录 */
CREATE TABLE dbo.food_record (
    id             BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_food_record PRIMARY KEY,
    user_id        BIGINT        NOT NULL,
    image_path     NVARCHAR(300) NULL,
    ai_raw         NVARCHAR(MAX) NULL,
    items_json     NVARCHAR(MAX) NULL,
    total_calories DECIMAL(8,1)  NOT NULL CONSTRAINT DF_record_kcal DEFAULT 0,
    total_carbs    DECIMAL(8,1)  NOT NULL CONSTRAINT DF_record_carbs DEFAULT 0,
    total_protein  DECIMAL(8,1)  NOT NULL CONSTRAINT DF_record_protein DEFAULT 0,
    total_fat      DECIMAL(8,1)  NOT NULL CONSTRAINT DF_record_fat DEFAULT 0,
    meal_type      NVARCHAR(10)  NULL,
    record_time    DATETIME2     NOT NULL CONSTRAINT DF_record_time DEFAULT SYSDATETIME(),
    CONSTRAINT FK_record_user FOREIGN KEY (user_id) REFERENCES dbo.app_user(id) ON DELETE CASCADE
);
GO
CREATE INDEX IX_record_user_time ON dbo.food_record(user_id, record_time);
GO

/* 3. 单餐 AI 评语 */
CREATE TABLE dbo.food_ai_comment (
    id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_food_ai_comment PRIMARY KEY,
    record_id  BIGINT        NOT NULL,
    comment    NVARCHAR(MAX) NOT NULL,
    suggestion NVARCHAR(MAX) NULL,
    model      NVARCHAR(50)  NULL,
    created_at DATETIME2     NOT NULL CONSTRAINT DF_comment_created DEFAULT SYSDATETIME(),
    CONSTRAINT FK_comment_record FOREIGN KEY (record_id) REFERENCES dbo.food_record(id) ON DELETE CASCADE
);
GO
CREATE UNIQUE INDEX UX_comment_record ON dbo.food_ai_comment(record_id);
GO

/* 4. 咨询会话 */
CREATE TABLE dbo.health_chat_session (
    id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_chat_session PRIMARY KEY,
    user_id    BIGINT       NOT NULL,
    title      NVARCHAR(100) NOT NULL CONSTRAINT DF_session_title DEFAULT N'新的咨询',
    created_at DATETIME2    NOT NULL CONSTRAINT DF_session_created DEFAULT SYSDATETIME(),
    updated_at DATETIME2    NOT NULL CONSTRAINT DF_session_updated DEFAULT SYSDATETIME(),
    CONSTRAINT FK_session_user FOREIGN KEY (user_id) REFERENCES dbo.app_user(id) ON DELETE CASCADE
);
GO

/* 5. 咨询消息 */
CREATE TABLE dbo.health_chat_msg (
    id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_chat_msg PRIMARY KEY,
    session_id BIGINT        NOT NULL,
    role       NVARCHAR(10)  NOT NULL,
    content    NVARCHAR(MAX) NOT NULL,
    msg_type   NVARCHAR(20)  NOT NULL CONSTRAINT DF_msg_type DEFAULT N'text',
    created_at DATETIME2     NOT NULL CONSTRAINT DF_msg_created DEFAULT SYSDATETIME(),
    CONSTRAINT FK_msg_session FOREIGN KEY (session_id) REFERENCES dbo.health_chat_session(id) ON DELETE CASCADE,
    CONSTRAINT CK_msg_role CHECK (role IN (N'user', N'ai'))
);
GO
CREATE INDEX IX_msg_session_time ON dbo.health_chat_msg(session_id, created_at);
GO

/* 6. 收藏 */
CREATE TABLE dbo.collect (
    id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_collect PRIMARY KEY,
    user_id    BIGINT        NOT NULL,
    type       NVARCHAR(20)  NOT NULL,
    title      NVARCHAR(100) NOT NULL,
    content    NVARCHAR(MAX) NOT NULL,
    ref_id     BIGINT        NULL,
    created_at DATETIME2     NOT NULL CONSTRAINT DF_collect_created DEFAULT SYSDATETIME(),
    CONSTRAINT FK_collect_user FOREIGN KEY (user_id) REFERENCES dbo.app_user(id) ON DELETE CASCADE,
    CONSTRAINT CK_collect_type CHECK (type IN (N'饮食方案', N'健康建议'))
);
GO
CREATE INDEX IX_collect_user ON dbo.collect(user_id, type);
GO

/* 7. 反馈 */
CREATE TABLE dbo.feedback (
    id         BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_feedback PRIMARY KEY,
    user_id    BIGINT        NOT NULL,
    content    NVARCHAR(MAX) NOT NULL,
    status     TINYINT       NOT NULL CONSTRAINT DF_feedback_status DEFAULT 0,
    created_at DATETIME2     NOT NULL CONSTRAINT DF_feedback_created DEFAULT SYSDATETIME(),
    handled_at DATETIME2     NULL,
    CONSTRAINT FK_feedback_user FOREIGN KEY (user_id) REFERENCES dbo.app_user(id) ON DELETE CASCADE,
    CONSTRAINT CK_feedback_status CHECK (status IN (0, 1))
);
GO
CREATE INDEX IX_feedback_status ON dbo.feedback(status);
GO

/* 8. 标签字典 */
CREATE TABLE dbo.tag (
    id       BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_tag PRIMARY KEY,
    tag_name NVARCHAR(50) NOT NULL,
    type     NVARCHAR(20) NOT NULL,
    sort     INT          NOT NULL CONSTRAINT DF_tag_sort DEFAULT 0,
    enabled  TINYINT      NOT NULL CONSTRAINT DF_tag_enabled DEFAULT 1,
    CONSTRAINT CK_tag_type CHECK (type IN (N'健康标签', N'食物分类'))
);
GO
CREATE INDEX IX_tag_type_sort ON dbo.tag(type, sort);
GO

/* 9. AI 模板 */
CREATE TABLE dbo.ai_template (
    id            BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ai_template PRIMARY KEY,
    code          NVARCHAR(50)  NOT NULL,
    name          NVARCHAR(100) NOT NULL,
    system_prompt NVARCHAR(MAX) NOT NULL,
    user_prompt   NVARCHAR(MAX) NOT NULL,
    updated_at    DATETIME2     NOT NULL CONSTRAINT DF_template_updated DEFAULT SYSDATETIME()
);
GO
CREATE UNIQUE INDEX UX_template_code ON dbo.ai_template(code);
GO

PRINT N'HealthAdvisorDB 结构与索引创建完成';
GO
