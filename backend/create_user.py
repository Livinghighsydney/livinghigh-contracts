"""Create a staff account directly (no invite email). Safe to run again: an existing account keeps its password.

    cd backend
    NEW_USER_PASSWORD='…' .venv/Scripts/python create_user.py --email a@livinghigh.com.au --name "A B" --role admin

    --switch-modules    this person may use Settings → Modules (the only way to give that right)
    --reset-password    also set the password of an existing account (signs them out everywhere)

Works on the database in DATABASE_URL. The password comes from the environment, or is asked for — never from a file.
"""
import argparse
import asyncio
import getpass
import os
import sys

from fastapi import FastAPI
from tortoise.contrib.fastapi import RegisterTortoise

from app.database import TORTOISE_ORM
from app.main import run_migrations
from app.models.user import Role, Session, User
from app.utils.security import hash_password, password_problem


async def main(a: argparse.Namespace) -> None:
    email = a.email.strip().lower()
    async with RegisterTortoise(FastAPI(), config=TORTOISE_ORM):
        await run_migrations()
        user = await User.get_or_none(email=email)
        password = None
        if user is None or a.reset_password:
            password = os.environ.get("NEW_USER_PASSWORD") or getpass.getpass("Password: ")
            if problem := password_problem(password):
                sys.exit(f"Password not accepted: {problem}")
        if user is None:
            user = await User.create(email=email, name=a.name, role=Role(a.role), password_hash=hash_password(password),
                                     can_switch_modules=a.switch_modules)
            print(f"OK  created {email}")
        else:
            fields = ["updated_at"]
            if a.switch_modules and not user.can_switch_modules:
                user.can_switch_modules = True
                fields.append("can_switch_modules")
            if password:
                user.password_hash = hash_password(password)
                fields.append("password_hash")
            await user.save(update_fields=fields)
            if password:
                await Session.filter(user=user).delete()
            print(f"OK  {email} already existed, updated: {[f for f in fields if f != 'updated_at'] or 'nothing'}")
        others = await User.filter(can_switch_modules=True).exclude(id=user.id).count()
        print(f"    role {user.role.value}, can switch modules: {user.can_switch_modules}, other people who can: {others}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Create a staff account.")
    p.add_argument("--email", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--role", choices=[r.value for r in Role], default="member")
    p.add_argument("--switch-modules", action="store_true")
    p.add_argument("--reset-password", action="store_true")
    asyncio.run(main(p.parse_args()))
