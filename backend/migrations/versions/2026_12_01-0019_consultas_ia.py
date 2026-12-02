"""consultas de IA

Tabla para contar las preguntas que llegan al modelo de lenguaje (tope diario por usuario).

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-01 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0019'
down_revision: Union[str, Sequence[str], None] = '0018'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'consultas_ia',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('usuario_id', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['usuario_id'], ['usuarios.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(op.f('ix_consultas_ia_usuario_id'), 'consultas_ia', ['usuario_id'], unique=False)
    op.create_index(op.f('ix_consultas_ia_created_at'), 'consultas_ia', ['created_at'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_consultas_ia_created_at'), table_name='consultas_ia')
    op.drop_index(op.f('ix_consultas_ia_usuario_id'), table_name='consultas_ia')
    op.drop_table('consultas_ia')
