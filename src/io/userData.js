class UserData {
    constructor () {
        this._username = '';
    }
    postData (data) {
        this._username = data.username;
    }
    getUsername () {
        return this._username;
    }
}
module.exports = UserData;
