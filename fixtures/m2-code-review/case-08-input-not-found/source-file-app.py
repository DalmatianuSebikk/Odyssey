import os


def handle_upload(file_name):
    os.system("convert " + file_name)
