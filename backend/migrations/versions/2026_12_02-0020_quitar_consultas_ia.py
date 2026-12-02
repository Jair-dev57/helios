"""quitar consultas de IA

El chat con IA se reemplaza por la busqueda global y la busqueda de proyecto (sin modelo de lenguaje),
asi que ya no hace falta contar las consultas diarias.

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-02 09:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0020'
down_revision: Union[str, Sequence[str], None] = '0019'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_index(op.f('ix_consultas_ia_created_at'), table_name='consultas_ia')
    op.drop_index(op.f('ix_consultas_ia_usuario_id'), table_name='consultas_ia')
    op.drop_table('consultas_ia')


def downgrade() -> None:
    """Downgrade schema."""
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
