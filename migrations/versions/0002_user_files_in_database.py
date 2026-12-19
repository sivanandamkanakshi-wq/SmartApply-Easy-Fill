
"""Store uploaded files in the database.

Revision ID: 0002_user_files_in_database
Revises: 0001_initial_smartapply_schema
Create Date: 2026-12-19
"""

from alembic import op
import sqlalchemy as sa


revision = "0002_user_files_in_database"
down_revision = "0001_initial_smartapply_schema"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "user_files",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("mimetype", sa.Text(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("updated_at", sa.TIMESTAMP(), server_default=sa.text("CURRENT_TIMESTAMP")),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("user_id", "name"),
    )


def downgrade():
    op.drop_table("user_files")
