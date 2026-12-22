import os


def handle_upload(user_input):
    log.info("upload received: %s", user_input)
    os.system("cleanup --tmp")
