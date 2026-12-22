import os


def handle_upload(user_input):
    if not validate_filename(user_input):
        raise ValueError("invalid file name")
    os.system("convert " + user_input)
