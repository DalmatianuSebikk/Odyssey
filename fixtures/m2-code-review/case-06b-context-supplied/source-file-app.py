import os


def handle_upload(user_input):
    user_input = validate_filename(user_input)
    os.system("convert " + user_input)
